// Three-way merge of a drawing by element id.
// Ported from the Orca Excalidraw plugin (build/src/scene-sync.js `mergeScenes`, MIT).
import { SAVED_APP_STATE, type RawElement } from './scene'
import { editedScene, isSceneError, type DecodedScene, type Scene } from './codec'

type Elementish = RawElement | undefined

const live = (element: Elementish): RawElement | undefined => (element && !element.isDeleted ? element : undefined)

// Why the nonce too: different edits can reach the same version; Excalidraw tells them apart by it.
const sameElement = (a: Elementish, b: Elementish): boolean =>
  a === b || (a !== undefined && b !== undefined && a.version === b.version && a.versionNonce === b.versionNonce)

/**
 * Three-way merge by element id: what this canvas changed since `base` wins, everything else comes
 * from `outside` (an agent or another editor). Canvas settings merge the same way, field by field.
 * An image keeps the outside picture until the editor draws the merged scene (`stale: true`).
 */
export function mergeScenes(base: DecodedScene, outside: DecodedScene, mine: DecodedScene): DecodedScene {
  if (isSceneError(base) || isSceneError(outside) || isSceneError(mine)) {
    return outside
  }
  const byId = (scene: Scene) => new Map(scene.elements.map((element) => [element.id, element]))
  const [was, theirs, ours] = [byId(base), byId(outside), byId(mine)]
  const ids = [...new Set([...theirs.keys(), ...ours.keys()])]
  const elements = ids
    .map((id) => {
      const mineChanged = !sameElement(live(was.get(id)), live(ours.get(id)))
      return live(mineChanged ? ours.get(id) : theirs.get(id))
    })
    .filter((element): element is RawElement => Boolean(element))
  const appState: Record<string, unknown> = { ...outside.appState }
  for (const key of SAVED_APP_STATE) {
    if (mine.appState[key] !== base.appState[key]) {
      appState[key] = mine.appState[key]
    }
  }
  // A look picked here wins, as a canvas change does.
  const look = mine.look !== base.look && mine.look ? { look: mine.look } : {}
  return editedScene(outside, { elements, appState, files: { ...outside.files, ...mine.files }, ...look })
}
