/**
 * CompareScene: fly through a detailed scene and compare AO methods across a divider.
 *
 * Route: /compare
 */
import { useEffect, useRef, useState } from 'react'
import { PerspectiveCamera, Vector3, WebGPURenderer } from 'three/webgpu'
import {
  AO_METHODS,
  AO_METHOD_KEYS,
  createAoComparison,
  type AoComparison,
  type AoMethod,
} from '../compare/aoMethods'
import {
  COMPARE_SCENES,
  COMPARE_SCENE_KEYS,
  disposeScene,
  type CompareSceneKey,
  type Viewpoint,
} from '../compare/scenes'

const KEYS: Record<string, readonly [right: number, up: number, back: number]> = {
  KeyW: [0, 0, -1],
  ArrowUp: [0, 0, -1],
  KeyS: [0, 0, 1],
  ArrowDown: [0, 0, 1],
  KeyA: [-1, 0, 0],
  ArrowLeft: [-1, 0, 0],
  KeyD: [1, 0, 0],
  ArrowRight: [1, 0, 0],
  KeyE: [0, 1, 0],
  KeyQ: [0, -1, 0],
}

interface View {
  left: AoMethod
  right: AoMethod
  aoOnly: boolean
  split: number
}

interface Stage {
  readonly comparison: AoComparison
  readonly goTo: (view: Omit<Viewpoint, 'name'>) => void
  timing: boolean
}

/**
 * `?scene=city&at=x,y,z,tx,ty,tz&left=cortao&right=packed&ao=1&split=0.4&ui=0`
 * opens one exact picture.
 */
const link = () => new URLSearchParams(window.location.search)
function sceneFromLink(): CompareSceneKey {
  const value = link().get('scene') as CompareSceneKey
  return COMPARE_SCENE_KEYS.includes(value) ? value : 'bistro'
}
function viewFromLink(): View {
  const query = link()
  const method = (key: string, other: AoMethod) => {
    const value = query.get(key) as AoMethod
    return AO_METHOD_KEYS.includes(value) ? value : other
  }
  const split = Number(query.get('split'))
  return {
    left: method('left', 'cortao'),
    right: method('right', 'packed'),
    aoOnly: query.get('ao') === '1',
    split: split > 0 && split < 1 ? split : 0.5,
  }
}
function placeFromLink(): Omit<Viewpoint, 'name'> | null {
  const [x, y, z, tx, ty, tz] = (link().get('at') ?? '').split(',').map(Number) as number[]
  const values = [x, y, z, tx, ty, tz] as [number, number, number, number, number, number]
  return values.every(Number.isFinite)
    ? { from: [values[0], values[1], values[2]], to: [values[3], values[4], values[5]] }
    : null
}

async function openStage(
  container: HTMLDivElement,
  signal: AbortSignal,
  key: CompareSceneKey,
  view: { readonly current: View },
): Promise<Stage | null> {
  if (!('gpu' in navigator)) {
    throw new Error('This page needs WebGPU. Try a current Chrome, Edge or Safari.')
  }
  const source = COMPARE_SCENES[key]
  const renderer = new WebGPURenderer({ antialias: false, powerPreference: 'high-performance' })
  const [scene] = await Promise.all([source.load(signal), renderer.init()])
  if (signal.aborted) {
    disposeScene(scene)
    renderer.dispose()
    return null
  }
  if (!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) {
    renderer.dispose()
    throw new Error('WebGPU did not start on this device.')
  }
  container.dataset.rendererBackend = 'webgpu'
  const canvas = renderer.domElement
  canvas.className = 'scene-canvas'
  canvas.tabIndex = 0
  canvas.setAttribute('aria-label', `${source.label} scene. Drag to look, W A S D to fly.`)
  container.prepend(canvas)
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75))

  const camera = new PerspectiveCamera(50, 1, 0.1, 600)
  camera.rotation.order = 'YXZ'
  const comparison = createAoComparison(renderer, scene, camera)
  const goTo: Stage['goTo'] = ({ from, to }) => {
    camera.position.set(...from)
    camera.lookAt(...to)
  }
  goTo(placeFromLink() ?? source.views[0])

  const resize = () => {
    const { clientWidth: w, clientHeight: h } = container
    if (w === 0 || h === 0) return
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    renderer.setSize(w, h)
  }
  resize()
  const observer = new ResizeObserver(resize)
  observer.observe(container)

  const held = new Set<string>()
  window.addEventListener(
    'keydown',
    (event) => {
      const { target } = event
      const inControl =
        target instanceof HTMLElement && target.closest('input, select, [role=slider]') !== null
      if (!(event.code in KEYS) || event.metaKey || event.ctrlKey || inControl) return
      held.add(event.code)
      event.preventDefault()
    },
    { signal },
  )
  window.addEventListener('keyup', (event) => held.delete(event.code), { signal })
  window.addEventListener('blur', () => held.clear(), { signal })
  canvas.addEventListener('pointerdown', (event) => canvas.setPointerCapture(event.pointerId), {
    signal,
  })
  canvas.addEventListener(
    'pointermove',
    (event) => {
      if (stage.timing || !canvas.hasPointerCapture(event.pointerId)) return
      const { rotation } = camera
      rotation.set(
        Math.max(-1.5, Math.min(1.5, rotation.x + event.movementY * 0.003)),
        rotation.y + event.movementX * 0.003,
        0,
      )
    },
    { signal },
  )

  const stage: Stage = { comparison, goTo, timing: false }
  const move = new Vector3()
  let last = performance.now()
  void renderer.setAnimationLoop((now: number) => {
    const seconds = Math.min(0.05, (now - last) / 1000)
    last = now
    if (stage.timing) return
    move.set(0, 0, 0)
    for (const code of held) {
      const [x, y, z] = KEYS[code] ?? [0, 0, 0]
      move.x += x
      move.y += y
      move.z += z
    }
    if (move.lengthSq() > 0) {
      move.normalize().multiplyScalar(source.speed * seconds)
      camera.position.add(move.applyQuaternion(camera.quaternion))
    }
    const { left, right, aoOnly, split } = view.current
    comparison.setSplit(split)
    comparison.render(left, right, aoOnly)
    container.dataset.ready = 'true'
  })
  signal.addEventListener('abort', () => {
    void renderer.setAnimationLoop(null)
    observer.disconnect()
    comparison.dispose()
    disposeScene(scene)
    renderer.dispose()
    canvas.remove()
  })
  return stage
}

function Choice<Key extends string>(props: {
  label: string
  value: Key
  options: Record<Key, { readonly label: string }>
  onChange: (value: Key) => void
}) {
  return (
    <label>
      <span>{props.label}</span>
      <select value={props.value} onChange={(event) => props.onChange(event.target.value as Key)}>
        {(Object.keys(props.options) as Key[]).map((key) => (
          <option key={key} value={key}>
            {props.options[key].label}
          </option>
        ))}
      </select>
    </label>
  )
}

const clampSplit = (value: number) => Math.max(0.02, Math.min(0.98, value))

export function CompareScene() {
  const [scene, setScene] = useState(sceneFromLink)
  const [view, setView] = useState(viewFromLink)
  // A new key gives each scene its own renderer, status and timings.
  return <Comparison key={scene} scene={scene} setScene={setScene} view={view} setView={setView} />
}

function Comparison(props: {
  scene: CompareSceneKey
  setScene: (scene: CompareSceneKey) => void
  view: View
  setView: React.Dispatch<React.SetStateAction<View>>
}) {
  const { scene, view, setView } = props
  const container = useRef<HTMLDivElement>(null)
  const stage = useRef<Stage | null>(null)
  const latest = useRef(view)
  const [status, setStatus] = useState(`Loading ${COMPARE_SCENES[scene].label}`)
  const [panelOpen] = useState(() => window.innerWidth > 720)
  const [ready, setReady] = useState(false)
  const [times, setTimes] = useState<Map<AoMethod, number> | null>(null)

  useEffect(() => {
    latest.current = view
  }, [view])

  useEffect(() => {
    const element = container.current
    if (!element) return
    const control = new AbortController()
    openStage(element, control.signal, scene, latest).then(
      (opened) => {
        stage.current = opened
        if (!opened) return
        setReady(true)
        setStatus('')
      },
      (error: unknown) => {
        if (!control.signal.aborted) setStatus(error instanceof Error ? error.message : String(error))
      },
    )
    return () => control.abort()
  }, [scene])

  const change = (next: Partial<View>) => setView((old) => ({ ...old, ...next }))
  const drag = (event: React.PointerEvent<HTMLElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
    const box = container.current?.getBoundingClientRect()
    if (box) change({ split: clampSplit((event.clientX - box.left) / box.width) })
  }
  const time = async () => {
    const { current } = stage
    if (!current || current.timing) return
    current.timing = true
    setTimes(null)
    try {
      setTimes(
        await current.comparison.time((done, total) =>
          setStatus(`Timing, round ${done + 1} of ${total}`),
        ),
      )
      setStatus('')
    } catch (error) {
      setStatus(`Timing stopped: ${error instanceof Error ? error.message : String(error)}`)
    }
    current.timing = false
  }
  const slowest = times ? Math.max(0.001, ...times.values()) : 1
  const bare = link().get('ui') === '0'
  const { credit, views } = COMPARE_SCENES[scene]

  return (
    <section className={bare ? 'scene-page compare bare' : 'scene-page compare'} ref={container}>
      {ready && view.left !== view.right && (
        <button
          type="button"
          className="divider"
          style={{ left: `${view.split * 100}%` }}
          role="slider"
          aria-label="Divider"
          aria-valuemin={2}
          aria-valuemax={98}
          aria-valuenow={Math.round(view.split * 100)}
          onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
          onPointerMove={drag}
          onKeyDown={(event) => {
            const step = event.key === 'ArrowLeft' ? -0.02 : event.key === 'ArrowRight' ? 0.02 : 0
            if (step) change({ split: clampSplit(view.split + step) })
          }}
        >
          <span className="side left">{AO_METHODS[view.left].label}</span>
          <span className="side right">{AO_METHODS[view.right].label}</span>
        </button>
      )}
      {!bare && (
        <details className="ao-panel" open={panelOpen}>
          <summary>Controls</summary>
          <Choice label="Scene" value={scene} options={COMPARE_SCENES} onChange={props.setScene} />
          <div className="row">
            <Choice
              label="Left"
              value={view.left}
              options={AO_METHODS}
              onChange={(left) => change({ left })}
            />
            <Choice
              label="Right"
              value={view.right}
              options={AO_METHODS}
              onChange={(right) => change({ right })}
            />
          </div>
          {ready && (
            <>
              <div className="row">
                <button
                  type="button"
                  aria-pressed={view.aoOnly}
                  onClick={() => change({ aoOnly: !view.aoOnly })}
                >
                  AO only
                </button>
                <button type="button" onClick={() => void time()}>
                  Time on this GPU
                </button>
              </div>
              <div className="row" role="group" aria-label="Viewpoints">
                {views.map((spot) => (
                  <button key={spot.name} type="button" onClick={() => stage.current?.goTo(spot)}>
                    {spot.name}
                  </button>
                ))}
              </div>
            </>
          )}
          {times && (
            <table>
              <caption>Time added per frame, in ms. Lower is better.</caption>
              <tbody>
                {AO_METHOD_KEYS.filter((key) => key !== 'off').map((key) => (
                  <tr key={key} title={AO_METHODS[key].detail}>
                    <th scope="row">{AO_METHODS[key].label}</th>
                    <td className="bar">
                      <i style={{ width: `${(Math.max(0, times.get(key) ?? 0) / slowest) * 100}%` }} />
                    </td>
                    <td>{(times.get(key) ?? 0).toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p role="status">{status || 'Drag to look. W A S D to fly, Q and E for down and up.'}</p>
          <p className="credit">
            Scene: <a href={credit.url}>{credit.text}</a>
          </p>
        </details>
      )}
    </section>
  )
}
