"use client"

import { useEffect, useRef } from "react"
import * as maplibregl from "maplibre-gl"
import "maplibre-gl/dist/maplibre-gl.css"
import { MAP_ATTRIBUTION, MAP_DEFAULT_CENTER, MAP_TILE_URL } from "../../lib/map-config"

export type Pin = { lat: number; lng: number; accuracyM?: number } | null

/** Tap-to-place pin on a MapLibre map (OSM raster tiles; see lib/map-config.ts). */
export function PinPicker({ value, onChange, label }: { value: Pin; onChange: (p: Pin) => void; label: string }) {
  const el = useRef<HTMLDivElement>(null)
  const map = useRef<maplibregl.Map | null>(null)
  const marker = useRef<maplibregl.Marker | null>(null)
  const cb = useRef(onChange)
  cb.current = onChange

  useEffect(() => {
    if (!el.current) return
    const m = new maplibregl.Map({
      container: el.current,
      style: { version: 8, sources: { base: { type: "raster", tiles: [MAP_TILE_URL], tileSize: 256, attribution: MAP_ATTRIBUTION } }, layers: [{ id: "base", type: "raster", source: "base" }] },
      center: value ? [value.lng, value.lat] : MAP_DEFAULT_CENTER,
      zoom: value ? 15 : 2,
    })
    map.current = m
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right")
    m.on("click", (e) => cb.current({ lat: round(e.lngLat.lat), lng: round(e.lngLat.lng) }))
    return () => {
      m.remove()
      map.current = null
      marker.current = null
    }
  }, [])

  useEffect(() => {
    const m = map.current
    if (!m) return
    if (!value) {
      marker.current?.remove()
      marker.current = null
      return
    }
    if (!marker.current) marker.current = new maplibregl.Marker({ draggable: true }).setLngLat([value.lng, value.lat]).addTo(m)
    else marker.current.setLngLat([value.lng, value.lat])
    marker.current.off("dragend", onDrag)
    function onDrag() {
      const p = marker.current?.getLngLat()
      if (p) cb.current({ lat: round(p.lat), lng: round(p.lng) })
    }
    marker.current.on("dragend", onDrag)
  }, [value])

  return <div ref={el} role="application" aria-label={label} className="h-64 w-full overflow-hidden rounded-lg border border-line-200" />
}

const round = (n: number) => Math.round(n * 1e6) / 1e6
