const createSVGElement = tag =>
    document.createElementNS('http://www.w3.org/2000/svg', tag)

export class Overlayer {
    #svg = createSVGElement('svg')
    #map = new Map()
    constructor() {
        Object.assign(this.#svg.style, {
            position: 'absolute', top: '0', left: '0',
            width: '100%', height: '100%',
            pointerEvents: 'none',
        })
    }
    get element() {
        return this.#svg
    }
    add(key, range, draw, options) {
        if (this.#map.has(key)) this.remove(key)
        if (typeof range === 'function') range = range(this.#svg.getRootNode())
        const rects = range.getClientRects()
        const element = draw(rects, options)
        this.#svg.append(element)
        this.#map.set(key, { range, draw, options, element, rects })
    }
    remove(key) {
        if (!this.#map.has(key)) return
        this.#svg.removeChild(this.#map.get(key).element)
        this.#map.delete(key)
    }
    redraw() {
        for (const obj of this.#map.values()) {
            const { range, draw, options, element } = obj
            this.#svg.removeChild(element)
            const rects = range.getClientRects()
            const el = draw(rects, options)
            this.#svg.append(el)
            obj.element = el
            obj.rects = rects
        }
    }
    hitTest({ x, y }) {
        const arr = Array.from(this.#map.entries())
        // loop in reverse to hit more recently added items first
        for (let i = arr.length - 1; i >= 0; i--) {
            const [key, obj] = arr[i]
            for (const { left, top, right, bottom } of obj.rects)
                if (top <= y && left <= x && bottom > y && right > x)
                    return [key, obj.range]
        }
        return []
    }
    static underline(rects, options = {}) {
        const { color = 'red', width: strokeWidth = 2, writingMode } = options
        const g = createSVGElement('g')
        g.setAttribute('fill', color)
        if (writingMode === 'vertical-rl' || writingMode === 'vertical-lr')
            for (const { right, top, height } of rects) {
                const el = createSVGElement('rect')
                el.setAttribute('x', right - strokeWidth)
                el.setAttribute('y', top)
                el.setAttribute('height', height)
                el.setAttribute('width', strokeWidth)
                g.append(el)
            }
        else for (const { left, bottom, width } of rects) {
            const el = createSVGElement('rect')
            el.setAttribute('x', left)
            el.setAttribute('y', bottom - strokeWidth)
            el.setAttribute('height', strokeWidth)
            el.setAttribute('width', width)
            g.append(el)
        }
        return g
    }
    static strikethrough(rects, options = {}) {
        const { color = 'red', width: strokeWidth = 2, writingMode } = options
        const g = createSVGElement('g')
        g.setAttribute('fill', color)
        if (writingMode === 'vertical-rl' || writingMode === 'vertical-lr')
            for (const { right, left, top, height } of rects) {
                const el = createSVGElement('rect')
                el.setAttribute('x', (right + left) / 2)
                el.setAttribute('y', top)
                el.setAttribute('height', height)
                el.setAttribute('width', strokeWidth)
                g.append(el)
            }
        else for (const { left, top, bottom, width } of rects) {
            const el = createSVGElement('rect')
            el.setAttribute('x', left)
            el.setAttribute('y', (top + bottom) / 2)
            el.setAttribute('height', strokeWidth)
            el.setAttribute('width', width)
            g.append(el)
        }
        return g
    }
    static squiggly(rects, options = {}) {
        const { color = 'red', width: strokeWidth = 2, writingMode } = options
        const g = createSVGElement('g')
        g.setAttribute('fill', 'none')
        g.setAttribute('stroke', color)
        g.setAttribute('stroke-width', strokeWidth)
        const block = strokeWidth * 1.5
        if (writingMode === 'vertical-rl' || writingMode === 'vertical-lr')
            for (const { right, top, height } of rects) {
                const el = createSVGElement('path')
                const n = Math.round(height / block / 1.5)
                const inline = height / n
                const ls = Array.from({ length: n },
                    (_, i) => `l${i % 2 ? -block : block} ${inline}`).join('')
                el.setAttribute('d', `M${right} ${top}${ls}`)
                g.append(el)
            }
        else for (const { left, bottom, width } of rects) {
            const el = createSVGElement('path')
            const n = Math.round(width / block / 1.5)
            const inline = width / n
            const ls = Array.from({ length: n },
                (_, i) => `l${inline} ${i % 2 ? block : -block}`).join('')
            el.setAttribute('d', `M${left} ${bottom}${ls}`)
            g.append(el)
        }
        return g
    }
    static highlight(rects, options = {}) {
        const {
            color = 'red', opacity, blendMode,
            radius = 0, paddingX = 0, paddingY = 0, fillLineGaps = false,
        } = options
        const g = createSVGElement('g')
        g.setAttribute('fill', color)
        g.style.opacity = opacity ?? 'var(--overlayer-highlight-opacity, .3)'
        g.style.mixBlendMode = blendMode ?? 'var(--overlayer-highlight-blend-mode, normal)'

        const padX = Math.max(0, paddingX)
        const padY = Math.max(0, paddingY)
        const cornerRadius = Math.max(0, radius)
        const appendRect = (left, top, width, height) => {
            if (width <= 0 || height <= 0) return
            const el = createSVGElement('rect')
            el.setAttribute('x', left)
            el.setAttribute('y', top)
            el.setAttribute('height', height)
            el.setAttribute('width', width)
            if (cornerRadius > 0) {
                const rx = Math.min(cornerRadius, width / 2, height / 2)
                el.setAttribute('rx', rx)
                el.setAttribute('ry', rx)
            }
            g.append(el)
        }

        const boxes = Array.from(rects)
            .filter(({ width, height }) => width > 0 && height > 0)
            .map(({ left, top, width, height }) => ({
                left, right: left + width, top, bottom: top + height,
                centerY: top + height / 2, height,
            }))
        if (boxes.length === 0) return g

        if (!fillLineGaps) {
            for (const box of boxes) {
                appendRect(
                    box.left - padX, box.top - padY,
                    box.right - box.left + padX * 2,
                    box.bottom - box.top + padY * 2,
                )
            }
            return g
        }

        boxes.sort((a, b) => a.centerY - b.centerY || a.left - b.left)
        const rows = []
        for (const box of boxes) {
            const row = rows.at(-1)
            if (row && Math.abs(box.centerY - row.centerY) <= Math.min(box.height, row.height) * 0.5) {
                row.boxes.push(box)
                row.rawTop = Math.min(row.rawTop, box.top)
                row.rawBottom = Math.max(row.rawBottom, box.bottom)
                row.centerY = (row.rawTop + row.rawBottom) / 2
                row.height = Math.max(row.height, box.height)
            } else {
                rows.push({
                    boxes: [box], rawTop: box.top, rawBottom: box.bottom,
                    centerY: box.centerY, height: box.height,
                })
            }
        }
        const mergeGap = Math.max(1, padX * 2)
        const clusters = []
        rows.forEach((row, rowIndex) => {
            const sorted = [...row.boxes].sort((a, b) => a.left - b.left)
            const rowClusters = []
            for (const box of sorted) {
                const cluster = rowClusters.at(-1)
                if (cluster && box.left <= cluster.right + mergeGap) {
                    cluster.left = Math.min(cluster.left, box.left)
                    cluster.right = Math.max(cluster.right, box.right)
                } else {
                    rowClusters.push({ left: box.left, right: box.right })
                }
            }
            for (const cluster of rowClusters) {
                const baseTop = row.rawTop - padY
                const baseBottom = row.rawBottom + padY
                clusters.push({
                    left: cluster.left,
                    right: cluster.right,
                    rowIndex,
                    baseTop,
                    baseBottom,
                    top: baseTop,
                    bottom: baseBottom,
                })
            }
        })

        // Connect stacked line boxes only inside the same column lane so ranges that cross
        // page/column boundaries never bridge unrelated rows on different pages.
        const parent = clusters.map((_, index) => index)
        const find = (index) => {
            let root = index
            while (parent[root] !== root) root = parent[root]
            let current = index
            while (parent[current] !== root) {
                const next = parent[current]
                parent[current] = root
                current = next
            }
            return root
        }
        const union = (a, b) => {
            const rootA = find(a)
            const rootB = find(b)
            if (rootA !== rootB) parent[rootB] = rootA
        }
        for (let i = 0; i < clusters.length; i += 1) {
            for (let j = i + 1; j < clusters.length; j += 1) {
                const a = clusters[i]
                const b = clusters[j]
                if (Math.min(a.right, b.right) > Math.max(a.left, b.left)) union(i, j)
            }
        }
        const lanes = new Map()
        for (let i = 0; i < clusters.length; i += 1) {
            const root = find(i)
            const lane = lanes.get(root) ?? []
            lane.push(clusters[i])
            lanes.set(root, lane)
        }
        const seamOverlap = Math.min(2, cornerRadius)
        for (const lane of lanes.values()) {
            const rowIndices = [...new Set(lane.map((cluster) => cluster.rowIndex))].sort(
                (a, b) => a - b,
            )
            for (let rowOffset = 0; rowOffset < rowIndices.length - 1; rowOffset += 1) {
                const upperRow = rowIndices[rowOffset]
                const lowerRow = rowIndices[rowOffset + 1]
                const upperClusters = lane.filter((cluster) => cluster.rowIndex === upperRow)
                const lowerClusters = lane.filter((cluster) => cluster.rowIndex === lowerRow)
                for (const upper of upperClusters) {
                    for (const lower of lowerClusters) {
                        if (Math.min(upper.right, lower.right) <= Math.max(upper.left, lower.left)) {
                            continue
                        }
                        if (upper.baseBottom >= lower.baseTop) {
                            continue
                        }
                        const gap = lower.baseTop - upper.baseBottom
                        const maxFillGap = Math.max(
                            32,
                            Math.max(
                                upper.baseBottom - upper.baseTop,
                                lower.baseBottom - lower.baseTop,
                            ) * 3,
                        )
                        if (gap > maxFillGap) {
                            continue
                        }
                        const midpoint = (upper.baseBottom + lower.baseTop) / 2
                        upper.bottom = Math.max(upper.bottom, midpoint + seamOverlap)
                        lower.top = Math.min(lower.top, midpoint - seamOverlap)
                    }
                }
            }
        }

        for (const cluster of clusters) {
            appendRect(
                cluster.left - padX, cluster.top,
                cluster.right - cluster.left + padX * 2,
                cluster.bottom - cluster.top,
            )
        }
        return g
    }
    static outline(rects, options = {}) {
        const { color = 'red', width: strokeWidth = 3, radius = 3 } = options
        const g = createSVGElement('g')
        g.setAttribute('fill', 'none')
        g.setAttribute('stroke', color)
        g.setAttribute('stroke-width', strokeWidth)
        for (const { left, top, height, width } of rects) {
            const el = createSVGElement('rect')
            el.setAttribute('x', left)
            el.setAttribute('y', top)
            el.setAttribute('height', height)
            el.setAttribute('width', width)
            el.setAttribute('rx', radius)
            g.append(el)
        }
        return g
    }
    // make an exact copy of an image in the overlay
    // one can then apply filters to the entire element, without affecting them;
    // it's a bit silly and probably better to just invert images twice
    // (though the color will be off in that case if you do heu-rotate)
    static copyImage([rect], options = {}) {
        const { src } = options
        const image = createSVGElement('image')
        const { left, top, height, width } = rect
        image.setAttribute('href', src)
        image.setAttribute('x', left)
        image.setAttribute('y', top)
        image.setAttribute('height', height)
        image.setAttribute('width', width)
        return image
    }
}

