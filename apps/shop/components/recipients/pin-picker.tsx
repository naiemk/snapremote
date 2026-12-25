"use client"

import { useEffect, useRef, useState } from "react"
import * as maplibregl from "maplibre-gl"
import "maplibre-gl/dist/maplibre-gl.css"
import type { DeliveryCountry } from "@snapremote/schemas/addresses"
import { MAP_ATTRIBUTION, MAP_TILE_URL, mapView } from "../../lib/map-config"

export type Pin = { lat: number; lng: number; accuracyM?: number } | null

/** Tap-to-place pin on a MapLibre map (OSM raster tiles; see lib/map-config.ts). */
export function PinPicker({ value, onChange, label, country, city, centre, showLocate = false, locateLabel, locatingLabel, locateFailedLabel }: { value: Pin; onChange: (p: Pin) => void; label: string; /** Where to open the map when there is no pin yet. */ country?: DeliveryCountry; city?: string | null; /** City centre [lng, lat]; wins over the built-in city table. */ centre?: [number, number]; /** Only the recipient confirm page offers "Use my location" (the buyer is not at the address). */ showLocate?: boolean; locateLabel: string; locatingLabel: string; locateFailedLabel: string }) {
  const [geo, setGeo] = useState<"idle" | "busy" | "failed">("idle")
  const el = useRef<HTMLDivElement>(null)
  const map = useRef<maplibregl.Map | null>(null)
  const marker = useRef<maplibregl.Marker | null>(null)
  const cb = useRef(onChange)
  cb.current = onChange
  const emitted = useRef<Pin>(null)
  const view = () => (centre ? { center: centre, zoom: 12 } : mapView(country, city))

  useEffect(() => {
    if (!el.current) return
    const m = new maplibregl.Map({
      container: el.current,
      style: { version: 8, sources: { base: { type: "raster", tiles: [location.origin + MAP_TILE_URL], tileSize: 256, attribution: MAP_ATTRIBUTION } }, layers: [{ id: "base", type: "raster", source: "base" }] },
      center: value ? [value.lng, value.lat] : view().center,
      zoom: value ? 15 : view().zoom,
    })
    map.current = m
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right")
    m.on("click", (e) => emit({ lat: round(e.lngLat.lat), lng: round(e.lngLat.lng) }))
    return () => {
      m.remove()
      map.current = null
      marker.current = null
    }
  }, [])

  // No pin yet: follow the chosen city / country.
  useEffect(() => {
    if (value || !map.current) return
    const v = view()
    map.current.jumpTo({ center: v.center, zoom: v.zoom })
  }, [country, city, centre?.[0], centre?.[1]])

  useEffect(() => {
    const m = map.current
    if (!m) return
    if (!value) {
      marker.current?.remove()
      marker.current = null
      return
    }
    // A pin set from outside (the address was geocoded) brings the map to it; the user's own taps and drags do not.
    if (!sameAs(value, emitted.current)) m.jumpTo({ center: [value.lng, value.lat], zoom: 16 })
    if (!marker.current) marker.current = new maplibregl.Marker({ draggable: true }).setLngLat([value.lng, value.lat]).addTo(m)
    else marker.current.setLngLat([value.lng, value.lat])
    marker.current.off("dragend", onDrag)
    function onDrag() {
      const p = marker.current?.getLngLat()
      if (p) emit({ lat: round(p.lat), lng: round(p.lng) })
    }
    marker.current.on("dragend", onDrag)
  }, [value])

  function emit(p: NonNullable<Pin>) {
    emitted.current = p
    cb.current(p)
  }

  function locate() {
    if (!navigator.geolocation) return setGeo("failed")
    setGeo("busy")
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const p = { lat: round(pos.coords.latitude), lng: round(pos.coords.longitude), accuracyM: Math.round(pos.coords.accuracy) }
        emit(p)
        map.current?.jumpTo({ center: [p.lng, p.lat], zoom: 16 })
        setGeo("idle")
      },
      () => setGeo("failed"),
      { enableHighAccuracy: true, timeout: 10000 },
    )
  }

  return (
    <div className="space-y-2">
      <div ref={el} role="application" aria-label={label} className="h-64 w-full touch-pan-y overflow-hidden rounded-lg border border-line-200" />
      {showLocate && (
        <button type="button" onClick={locate} disabled={geo === "busy"} className="h-11 w-full rounded-lg border border-line-200 bg-white px-3 text-sm font-medium">
          {geo === "busy" ? locatingLabel : locateLabel}
        </button>
      )}
      {showLocate && geo === "failed" && <p role="status" className="text-xs text-red-600">{locateFailedLabel}</p>}
    </div>
  )
}

const sameAs = (a: Pin, b: Pin) => !!a && !!b && a.lat === b.lat && a.lng === b.lng
const round = (n: number) => Math.round(n * 1e6) / 1e6
