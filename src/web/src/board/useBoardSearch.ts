import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { BoardDetail, BucketDetail, CardDetail, Point, Rect } from '../api/types'
import type { SearchResult } from './BoardSearch'
import { keyTargetIgnored, shortcut } from './keys'
import { CARD_HEIGHT, CARD_WIDTH } from './layout'
import { reducedMotion } from './motion'
import { foundByNumber, labelsByCard, matchBucket, matchCard, searchTerms, type SearchField } from './search'

/** A scroll to a card or bucket asked for, done after the next render (see useReveal). */
interface Reveal {
  /** Scroll after the next render, once the list of results has its new size. */
  pending: boolean
  /** The card to scroll to instead of the search result: one put back from the trash. */
  id: string | null
  /** Where a smooth scroll is heading: quick key repeats are measured from there, not from a frame halfway. */
  heading: { left: number; top: number; until: number } | null
}

interface BoardSearchOptions {
  board: BoardDetail
  /** The cards on the board (not folded away in a collapsed bucket). */
  visibleCards: CardDetail[]
  /** The collapsed buckets. */
  collapsedIds: Set<string>
  /** Whether the filters fade a card. */
  filterFaded: (card: CardDetail) => boolean
  /** Opens a card, as a card opens anywhere. */
  expand: (id: string) => void
  /** Shows a bucket picked from the results in front of the others (here only). */
  showBucket: (id: string) => void
}

/**
 * The board search (BoardSearch): closed, or its words, the result picked and whether its list of results shows. Not
 * kept either. "/" or Ctrl/Cmd+F opens it.
 */
export function useBoardSearch({ board, visibleCards, collapsedIds, filterFaded, expand, showBucket }: BoardSearchOptions) {
  /** Null when closed; `current` null: the first result. */
  const [search, setSearch] = useState<{ query: string; current: string | null; listOpen: boolean } | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  /** Focus for the search field after the next render: with its words selected, or the text cursor at the end. */
  const focus = useRef<'select' | 'end' | null>(null)
  const reveal = useRef<Reveal>({ pending: false, id: null, heading: null })

  // Fields, menus and other windows keep "/" and Ctrl/Cmd+F; the open card gives way to the search.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const find = shortcut(e, 'f', { shift: false })
      const slash = e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey
      if (!find && !slash) return
      if (e.target && e.target === inputRef.current) {
        // In the search field, Ctrl/Cmd+F selects its words.
        if (find) {
          e.preventDefault()
          inputRef.current.select()
        }
        return
      }
      if (keyTargetIgnored(e.target, { editable: true, inCard: true })) return
      e.preventDefault()
      open()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  useLayoutEffect(() => {
    const input = inputRef.current
    if (!focus.current || !input) return
    input.focus({ preventScroll: true })
    if (focus.current === 'select') input.select()
    else input.setSelectionRange(input.value.length, input.value.length)
    focus.current = null
  })

  const terms = useMemo(() => searchTerms(search?.query ?? ''), [search?.query])
  const cardLabels = useMemo(() => labelsByCard(board.labels), [board.labels])
  const matches = useMemo(() => {
    const found = new Map<string, SearchField[]>()
    if (terms.length === 0) return found
    for (const card of visibleCards) {
      const fields = matchCard(card, terms, cardLabels)
      if (fields) found.set(card.id, fields)
    }
    return found
  }, [visibleCards, terms, cardLabels])
  // The results are the matches the filters let through, in board order (bucket by bucket, loose cards last), after
  // the cards found by their number.
  // Buckets found by their name come between those, collapsed ones too.
  const shown = board.cards.filter((n) => matches.has(n.id) && !filterFaded(n))
  const cardResult = (card: CardDetail): SearchResult => ({ kind: 'card', id: card.id, card, fields: matches.get(card.id)! })
  const results: SearchResult[] = [
    ...shown.filter((n) => foundByNumber(n, terms)).map(cardResult),
    ...board.buckets.filter((b) => matchBucket(b.name, terms)).map((bucket): SearchResult => ({ kind: 'bucket', id: bucket.id, bucket })),
    ...shown.filter((n) => !foundByNumber(n, terms)).map(cardResult),
  ]
  /** Cards folded away in collapsed buckets that would be results. */
  const folded = terms.length === 0 ? [] : board.cards.filter((n) => n.bucketId && collapsedIds.has(n.bucketId) && !filterFaded(n) && matchCard(n, terms, cardLabels))
  /** How many matching cards each bucket holds, so the search marks it: the results in it, or the folded ones. */
  const hits = new Map<string, number>()
  for (const { bucketId } of [...shown, ...folded]) {
    if (bucketId) hits.set(bucketId, (hits.get(bucketId) ?? 0) + 1)
  }
  /** The buckets found by their name. */
  const named = new Set(results.flatMap((r) => (r.kind === 'bucket' ? [r.id] : [])))
  /** The result being looked at (a card's or a bucket's id): the one picked, or else the first. */
  const current = results.find((r) => r.id === search?.current)?.id ?? results[0]?.id ?? null

  /** Opens the search with its words selected. An open card stays open; picking a result swaps it for that one. */
  function open() {
    setSearch((s) => ({ query: s?.query ?? '', current: s?.current ?? null, listOpen: true }))
    focus.current = 'select'
  }

  function close() {
    setSearch(null)
    reveal.current.heading = null
  }

  /** Scrolls to a card after the next render (default: the result being looked at, a card or a bucket). */
  function revealSoon(id?: string) {
    if (id) reveal.current.id = id
    reveal.current.pending = true
  }

  return {
    state: search,
    inputRef,
    terms,
    matches,
    results,
    folded,
    hits,
    named,
    current,
    open,
    close,
    revealSoon,
    /** The card or bucket a scroll was asked for (useReveal), once; null when none was. */
    takeReveal(): string | null {
      const r = reveal.current
      if (!r.pending) return null
      r.pending = false
      const id = r.id ?? current
      r.id = null
      return id
    },
    /** Where a smooth scroll to a card is heading, while it is under way. */
    heading: () => {
      const heading = reveal.current.heading
      return heading && heading.until > performance.now() ? heading : null
    },
    setHeading: (to: { left: number; top: number }) => {
      reveal.current.heading = { ...to, until: performance.now() + 600 }
    },
    /** Whether the search fades a card: it has words, and the card has none of them. */
    misses: (card: CardDetail) => terms.length > 0 && !matches.has(card.id),
    setListOpen: (listOpen: boolean) => setSearch((s) => s && { ...s, listOpen }),
    changeQuery(query: string) {
      setSearch((s) => s && { ...s, query, listOpen: true })
      revealSoon()
    },
    /** Moves through the results, wrapping around; the board scrolls to the new one. */
    move(direction: 1 | -1) {
      if (!search) return
      const i = results.findIndex((r) => r.id === current)
      const next = results.length > 0 ? results[(i + direction + results.length) % results.length] : null
      setSearch({ ...search, current: next?.id ?? null, listOpen: true })
      if (next?.kind === 'bucket') showBucket(next.id)
      revealSoon()
    },
    /**
     * Opens a result: a card as a card opens anywhere; for a bucket the board moves to it and shows it in front. The
     * search keeps its words, so Escape comes back to the same results.
     */
    openResult(id: string) {
      // The opened card takes focus from the search field, so Escape and typing go to it.
      setSearch((s) => s && { ...s, current: id, listOpen: false })
      if (results.some((r) => r.kind === 'bucket' && r.id === id)) {
        showBucket(id)
        revealSoon(id)
      } else expand(id)
    },
    /** A press on a card: when it is a result, it becomes the one being looked at. */
    lookAt(id: string) {
      if (search && results.some((r) => r.id === id)) setSearch({ ...search, current: id, listOpen: false })
    },
    /** Back to the list of results (an open card was closed), with the text cursor at the end of the words. */
    showResults() {
      if (!search) return
      setSearch({ ...search, listOpen: true })
      focus.current = 'end'
    },
  }
}

export type BoardSearchState = ReturnType<typeof useBoardSearch>

/** A rectangle in the board's viewport, in screen pixels. */
interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

interface RevealOptions {
  scrollRef: RefObject<HTMLDivElement | null>
  /** The search, hints and view-only badge at the top of the board. */
  boardTop: RefObject<HTMLDivElement | null>
  board: BoardDetail
  zoom: number
  /** Where canvas point 0,0 is in the scrolled area. */
  origin: Point
  cardPoint: (card: CardDetail) => Point
  /** Where a bucket is shown: its square when collapsed. */
  bucketShown: (bucket: BucketDetail) => Rect
}

/**
 * Does the scroll a search asked for after a render. Call it after the board's view (useBoardView), so the scroll
 * position has followed a change of the canvas's top-left first.
 */
export function useReveal(search: BoardSearchState, { scrollRef, boardTop, board, zoom, origin, cardPoint, bucketShown }: RevealOptions) {
  /** Where a card or bucket is on the canvas. */
  function rectOf(id: string): Rect | null {
    const card = board.cards.find((n) => n.id === id)
    if (card) return { ...cardPoint(card), width: CARD_WIDTH, height: CARD_HEIGHT }
    const bucket = board.buckets.find((b) => b.id === id)
    return bucket ? bucketShown(bucket) : null
  }

  /**
   * Scrolls the board so a card or bucket is on screen and not under the search, its results or another floating
   * control. When it has to move, it lands in the middle of the space below the search; a bucket too big for that space
   * shows its top-left corner, with its name, there.
   */
  function scrollTo(id: string) {
    const el = scrollRef.current
    const at = rectOf(id)
    if (!el || !at) return
    const frame = el.getBoundingClientRect()
    const from = search.heading() ?? { left: el.scrollLeft, top: el.scrollTop }
    const width = at.width * zoom
    const height = at.height * zoom
    const left = at.x * zoom + origin.x - from.left
    const top = at.y * zoom + origin.y - from.top
    const box: Box = { left, top, right: left + width, bottom: top + height }
    // Floating controls, with a little room around them.
    const around = (node: Element | null | undefined): Box | null => {
      const r = node?.getBoundingClientRect()
      if (!r || r.width === 0) return null
      return { left: r.left - frame.left - 8, top: r.top - frame.top - 8, right: r.right - frame.left + 8, bottom: r.bottom - frame.top + 8 }
    }
    const section = el.parentElement
    const stack = around(boardTop.current)
    const rail = around(section?.querySelector('.tool-rail'))
    const covers = [stack, rail, around(section?.querySelector('.view-controls')), around(section?.querySelector('.board-filters'))]
    const covered = covers.some((r) => r && box.left < r.right && box.right > r.left && box.top < r.bottom && box.bottom > r.top)
    if (!covered && box.left >= 0 && box.top >= 0 && box.right <= el.clientWidth && box.bottom <= el.clientHeight) return
    const area: Box = { left: rail?.right ?? 16, top: stack?.bottom ?? 16, right: el.clientWidth - 16, bottom: el.clientHeight - 16 }
    // Where its top-left corner goes on screen: centered in the area, or at its corner when it doesn't fit.
    const x = area.left + Math.max(0, (area.right - area.left - width) / 2)
    const y = area.top + Math.max(0, (area.bottom - area.top - height) / 2)
    const to = {
      left: Math.min(Math.max(0, at.x * zoom + origin.x - x), el.scrollWidth - el.clientWidth),
      top: Math.min(Math.max(0, at.y * zoom + origin.y - y), el.scrollHeight - el.clientHeight),
    }
    search.setHeading(to)
    el.scrollTo({ ...to, behavior: reducedMotion() ? 'auto' : 'smooth' })
  }

  useLayoutEffect(() => {
    const id = search.takeReveal()
    if (id) scrollTo(id)
  })
}
