import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as tf from '@tensorflow/tfjs-core'
import '@tensorflow/tfjs-backend-cpu'
import * as converter from '@tensorflow/tfjs-converter'

const root = new URL('../', import.meta.url).pathname

const [modelJson, weightData] = await Promise.all([
  readFile(join(root, 'src/vendor/person-background/models/general/model.json'), 'utf8').then(JSON.parse),
  readFile(join(root, 'src/vendor/person-background/models/general/group1-shard1of1.bin')),
])
await tf.setBackend('cpu')
await tf.ready()
const model = await converter.loadGraphModel(tf.io.fromMemory({
  modelTopology: modelJson.modelTopology,
  weightSpecs: modelJson.weightsManifest.flatMap((manifest) => manifest.weights),
  weightData,
}))
let mask
try {
  mask = tf.tidy(() => {
    // A deterministic synthetic RGB image proves the pinned model, reviewed
    // transform, and channel selection can execute without external codecs,
    // a network fixture, or a browser. It is deliberately not a quality test.
    const pixels = new Uint8Array(256 * 256 * 3)
    for (let y = 0; y < 256; y += 1) for (let x = 0; x < 256; x += 1) {
      const offset = (y * 256 + x) * 3
      const silhouette = x > 80 && x < 176 && y > 24 && y < 232
      pixels[offset] = silhouette ? 72 : 190
      pixels[offset + 1] = silhouette ? 118 : 170
      pixels[offset + 2] = silhouette ? 154 : 150
    }
    const input = tf.div(tf.expandDims(tf.cast(tf.tensor3d(pixels, [256, 256, 3], 'int32'), 'float32')), 255)
    const prediction = model.predict(input)
    const tensor = Array.isArray(prediction) ? prediction[0] : prediction
    if (!tensor || !('shape' in tensor)) throw new Error('Pinned model did not return its reviewed two-channel tensor.')
    return tf.squeeze(tf.slice(tensor, [0, 0, 0, 1], [-1, -1, -1, 1]))
  })
  const values = await mask.data()
  if (values.length !== 256 * 256 || values.some((value) => !Number.isFinite(value) || value < 0 || value > 1)) {
    throw new Error('Pinned person model did not produce a bounded 256² channel-1 probability mask.')
  }
  console.log(`Pinned general person-model execution passed: channel-1 mask ${values.length} values.`)
} finally {
  mask?.dispose()
  model.dispose()
  tf.disposeVariables()
}
