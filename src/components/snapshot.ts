import { Vector2 } from 'three'
import type { RootState } from '@react-three/fiber'
import { setPixelRatio } from '../engine/materials'

/*
 * Developer tool: save the 3D view as a PNG with a transparent background, for video
 * and Photoshop work. Only the canvas is saved - the labels, gizmo and buttons are
 * HTML on top of it, so they are left out; the backdrop is the page's, not the canvas's.
 * The picture is the view exactly as framed on screen, drawn again at a higher
 * resolution (the ink outlines are scaled with it, so they keep their weight).
 */

/** Shown in development, or anywhere with `?dev` in the address. */
export const DEV_TOOLS = import.meta.env.DEV || new URLSearchParams(window.location.search).has('dev')

let state: (() => RootState) | null = null

/** The viewer hands over its three.js state here (see `Viewer`). */
export function bindSnapshot(get: (() => RootState) | null) {
  state = get
}

/** The current view as a PNG data URL whose long side is about `long` pixels. */
export function takeSnapshot(long = 4096): string | null {
  if (!state) return null
  const { gl, scene, camera, viewport, invalidate } = state()
  const size = gl.getSize(new Vector2())
  const side = Math.max(size.x, size.y)
  const ratio = Math.min(long, gl.capabilities.maxTextureSize, 8192) / side
  const old = gl.getPixelRatio()
  try {
    gl.setPixelRatio(ratio)
    setPixelRatio(ratio)
    gl.setClearColor(0x000000, 0)
    gl.render(scene, camera)
    // read straight after drawing, before the browser gets a chance to clear the buffer
    return gl.domElement.toDataURL('image/png')
  } finally {
    gl.setPixelRatio(old)
    setPixelRatio(viewport.dpr)
    invalidate()
  }
}

/** Takes a snapshot and downloads it as `<name>-<date-time>.png`. */
export async function downloadSnapshot(name: string, long?: number) {
  const url = takeSnapshot(long)
  if (!url) return
  const blob = await (await fetch(url)).blob()
  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `${name}-${stamp}.png`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
