import { getNonDeletedElements, serializeAsJSON } from '@excalidraw/excalidraw'
import type { Serializer } from '@flowdraw/core'

/** Excalidraw's own serializer, as the plugin calls it. */
export const serializeScene: Serializer = (scene) =>
  serializeAsJSON(getNonDeletedElements(scene.elements as any) as any, scene.appState as any, scene.files as any, 'local')
