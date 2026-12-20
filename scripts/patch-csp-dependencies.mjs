import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const calculateOnly = process.argv.includes('--calculate')
const root = process.cwd()
const dynamicConstructor = ['new', 'Function'].join(' ')
const functionConstructor = ['Func', 'tion'].join('')
const pdfJsModificationNotice = `/*! Modified by WITHOUT. on 2026-08-17: dynamic code generation is disabled and fail-closed operator-list/image-decode safety guards are added. The upstream copyright and Apache-2.0 license notice are retained below. */\n`

const evalProbe = `function isEvalSupported() {
  try {
    ${dynamicConstructor}("");
    return true;
  } catch {
    return false;
  }
}`

const postScriptCompiler = `    if (factory.isEvalSupported && FeatureTest.isEvalSupported) {
      const compiled = new PostScriptCompiler().compile(code, domain, range);
      if (compiled) {
        return ${dynamicConstructor}("src", "srcOffset", "dest", "destOffset", compiled);
      }
    }
`

const pdfImageSizeGuard = `    if (maxImageSize !== -1 && w * h > maxImageSize) {
      const msg = "Image exceeded maximum allowed size and was removed.";
      if (!ignoreErrors) {
        throw new Error(msg);
      }
      warn(msg);
      return;
    }
`

const boundedPdfImageSizeGuard = `    const imagePixels = w * h;
    if (maxImageSize !== -1) {
      if (!Number.isSafeInteger(w) || !Number.isSafeInteger(h) || w < 1 || h < 1 || !Number.isSafeInteger(imagePixels)) {
        throw new Error("Image dimensions are invalid for bounded decoding.");
      }
      if (imagePixels > maxImageSize) {
        const msg = "Image exceeded maximum allowed size and was removed.";
        if (!ignoreErrors) {
          throw new Error(msg);
        }
        warn(msg);
        return;
      }
      const pageImageBudget = this._withoutPageImageBudget;
      if (pageImageBudget.pixels + imagePixels > maxImageSize * 3) {
        const msg = "Page images exceeded the cumulative maximum allowed size and were removed.";
        if (!ignoreErrors) {
          throw new Error(msg);
        }
        warn(msg);
        return;
      }
      pageImageBudget.pixels += imagePixels;
    }
`

const pdfEvaluatorCacheInit = `    this.type3FontRefs = null;
    this._regionalImageCache = new RegionalImageCache();
`

const boundedPdfEvaluatorCacheInit = `    this.type3FontRefs = null;
    this._withoutPageImageBudget = {
      pixels: 0
    };
    this._regionalImageCache = new RegionalImageCache();
`

const pdfOperatorListFailureHandler = `      }, reason => {
        intentState.streamReader = null;
        if (this._transport.destroyed) {
          return;
        }
        if (intentState.operatorList) {
          intentState.operatorList.lastChunk = true;
          for (const internalRenderTask of intentState.renderTasks) {
            internalRenderTask.operatorListChanged();
          }
          this.#tryCleanup();
        }
        if (intentState.displayReadyCapability) {
          intentState.displayReadyCapability.reject(reason);
        } else if (intentState.opListReadCapability) {
          intentState.opListReadCapability.reject(reason);
        } else {
          throw reason;
        }
      });
`

const boundedPdfOperatorListFailureHandler = `      }, reason => {
        intentState.streamReader = null;
        if (this._transport.destroyed) {
          return;
        }
        const opListReadCapability = intentState.opListReadCapability;
        if (opListReadCapability) {
          opListReadCapability.reject(reason);
        }
        if (intentState.operatorList) {
          intentState.operatorList.lastChunk = true;
          for (const internalRenderTask of intentState.renderTasks) {
            internalRenderTask.operatorListChanged();
          }
          this.#tryCleanup();
        }
        if (intentState.displayReadyCapability) {
          intentState.displayReadyCapability.reject(reason);
        } else if (!opListReadCapability) {
          throw reason;
        }
      });
`

const targets = [
  {
    relative: 'node_modules/pdfjs-dist/build/pdf.mjs',
    originalHash: '588869338954ac10ea65ee2347697f1199628178ea7c8ffd9ce0e1344323c47f',
    patchedHash: '9ce2325f76f5546fe14faa11ae40279c070131b843a29ac83d907673e3af292a',
    transform(source) {
      const withoutEval = replaceExactlyOnce(source, evalProbe, 'function isEvalSupported() {\n  return false;\n}', this.relative)
      const withFailureChannel = replaceExactlyOnce(withoutEval, pdfOperatorListFailureHandler, boundedPdfOperatorListFailureHandler, this.relative)
      return addPdfJsModificationNotice(withFailureChannel, this.relative)
    },
  },
  {
    relative: 'node_modules/pdfjs-dist/build/pdf.worker.mjs',
    originalHash: '26c0b99111410388f0698d542b132a3f96b49c47e54b378c822cb10e0cd7f41a',
    patchedHash: '6f4b8192404f63dc3da8ade365863a098f7ab563671ad33ada38268bef6f66df',
    transform(source) {
      const withoutProbe = replaceExactlyOnce(source, evalProbe, 'function isEvalSupported() {\n  return false;\n}', this.relative)
      const withoutPostScript = replaceExactlyOnce(withoutProbe, postScriptCompiler, '', this.relative)
      const withImageBudget = replaceExactlyOnce(withoutPostScript, pdfImageSizeGuard, boundedPdfImageSizeGuard, this.relative)
      const withSharedImageBudget = replaceExactlyOnce(withImageBudget, pdfEvaluatorCacheInit, boundedPdfEvaluatorCacheInit, this.relative)
      return addPdfJsModificationNotice(withSharedImageBudget, this.relative)
    },
  },
  {
    relative: 'node_modules/xlsx/xlsx.mjs',
    originalHash: '1a0fb062ee9781b13f6687371b202aaefc53b6ce55b530c027e01f9c087b77db',
    patchedHash: 'c04e610ae8042ec4368d6039662024fff03e0c8a7ab768afd81bf1b7273de7c5',
    transform(source) {
      return patchSheetJs(source, this.relative)
    },
  },
  {
    relative: 'node_modules/xlsx/xlsx.js',
    originalHash: 'fd159f1e2d694e12cd0709c1ec1b63c6e1f045d2c4ce857a346f9b965798cbfa',
    patchedHash: 'e309db742c6c2915f413ed80db04ba09bfd34802d0f72e0b26074cad05d8ed03',
    transform(source) {
      return patchSheetJs(source, this.relative)
    },
  },
  {
    relative: 'node_modules/tesseract.js/dist/worker.min.js',
    originalHash: '38645599043239c0eb6db08a6504a92dcdc292200535f3e9339cd77c4443b842',
    patchedHash: 'd057159e599d4eec14c1d222bd21d4931fd239a932e8496c784a5020b54a887d',
    transform(source) {
      return patchTesseractWorker(source, this.relative)
    },
  },
  {
    relative: 'node_modules/tesseract.js/src/worker/browser/defaultOptions.js',
    originalHash: '66a296b99446fdf1bc80004f601e17c2d1f77861874091923eb3d92c079c082f',
    patchedHash: '1ebd2f00ff5535a6de6c11537cf4d6b5dfafd6b2c309318990dabc5f732206de',
    transform(source) {
      const withoutVersion = replaceExactlyOnce(
        source,
        "const version = require('../../../package.json').version;\n",
        '',
        this.relative,
      )
      return replaceExactlyOnce(
        withoutVersion,
        '  workerPath: `https://cdn.jsdelivr.net/npm/tesseract.js@v${version}/dist/worker.min.js`,',
        "  workerPath: '',",
        this.relative,
      )
    },
  },
  {
    relative: 'node_modules/regenerator-runtime/runtime.js',
    originalHash: 'e4fa2bcc7507e23fb226bad104bd3c526149ebc9891afbc4bb3a4a0c88afded3',
    patchedHash: 'c7e6b75393230b3c53cfd1701ae855ce0067b08a2dcdacd6a23e08bb6729c5f3',
    transform(source) {
      return replaceExactlyOnce(
        source,
        `  } else {\n    ${functionConstructor}("r", "regeneratorRuntime = r")(runtime);\n  }`,
        '  }',
        this.relative,
      )
    },
  },
  {
    relative: 'node_modules/onnxruntime-web/dist/ort.wasm.bundle.min.mjs',
    originalHash: 'fed5da27ecd0ed03f8408d05d389f6add344e8dc10fef3dcdb90ec8490078877',
    patchedHash: '6b5ae20dac92a165196ea8c7eae41df2b0f4d7720f2fca2d11e3a8434573c4a8',
    transform(source) {
      return patchOnnxRuntimeWasmBundle(source, this.relative)
    },
  },
]

for (const target of targets) {
  const absolute = resolve(root, target.relative)
  const current = await readFile(absolute, 'utf8')
  const currentHash = sha256(current)
  if (currentHash === target.patchedHash) continue
  if (currentHash !== target.originalHash) {
    throw new Error(`Refusing to patch unexpected dependency bytes: ${target.relative} (${currentHash})`)
  }
  const patched = target.transform(current)
  if (/new\s+Function\s*\(/u.test(patched)) {
    throw new Error(`CSP patch left dynamic code generation in ${target.relative}`)
  }
  const patchedHash = sha256(patched)
  if (calculateOnly) {
    console.log(`${target.relative}: ${patchedHash}`)
    continue
  }
  if (patchedHash !== target.patchedHash) {
    throw new Error(`CSP patch hash mismatch for ${target.relative}: ${patchedHash}`)
  }
  await writeFile(absolute, patched, 'utf8')
}

if (!calculateOnly) console.log('CSP dependency patches verified.')

function replaceExactlyOnce(source, search, replacement, relative) {
  const first = source.indexOf(search)
  if (first < 0 || source.indexOf(search, first + search.length) >= 0) {
    throw new Error(`Expected exactly one audited CSP patch target in ${relative}`)
  }
  return `${source.slice(0, first)}${replacement}${source.slice(first + search.length)}`
}

function addPdfJsModificationNotice(source, relative) {
  if (!source.startsWith('/**\n * @licstart') || source.includes(pdfJsModificationNotice.trim())) {
    throw new Error(`Expected one unmodified PDF.js licence header in ${relative}`)
  }
  return `${pdfJsModificationNotice}${source}`
}

function patchSheetJs(source, relative) {
  const withoutMarkupRead = replaceDelimitedExactlyOnce(
    source,
    ': htmldecode(elt.',
    ';\n\t\t\tvar z',
    ': (elt.textContent == null ? "" : elt.textContent)',
    relative,
  )
  return replaceDelimitedExactlyOnce(
    withoutMarkupRead,
    '\t\t\t/* The first link is used.',
    '\t\t\tif(dense)',
    '\t\t\t/* HTML table import intentionally omits embedded hyperlinks. */\n',
    relative,
  )
}

function patchTesseractWorker(source, relative) {
  let patched = replaceExactlyOnce(
    source,
    'globalThis.regeneratorRuntime=i:Function("r","regeneratorRuntime = r")(i)',
    'globalThis.regeneratorRuntime=i:void 0',
    relative,
  )
  patched = replaceExactlyOnce(
    patched,
    `try{return this||${dynamicConstructor}("return this")()}catch(t){if("object"==typeof window)return window}`,
    'if("object"==typeof self)return self;if("object"==typeof window)return window',
    relative,
  )
  patched = replaceExactlyOnce(
    patched,
    '(async t=>{try{return"undefined"!=typeof MessageChannel&&(new MessageChannel).port1.postMessage(new SharedArrayBuffer(1)),WebAssembly.validate(t)}catch(t){return!1}})',
    '(async()=>!1)',
    relative,
  )
  patched = replaceExactlyOnce(
    patched,
    'if("undefined"!=typeof SharedArrayBuffer&&(et(t,SharedArrayBuffer)||t&&et(t.buffer,SharedArrayBuffer)))return w(t,e,r);',
    '',
    relative,
  )
  patched = replaceExactlyOnce(
    patched,
    '"https://cdn.jsdelivr.net/npm/tesseract.js-core@v".concat(s.substring(1))',
    '""',
    relative,
  )
  patched = replaceExactlyOnce(
    patched,
    '"https://cdn.jsdelivr.net/npm/@tesseract.js-data/".concat(i,m?"/4.0.0_best_int":"/4.0.0")',
    '""',
    relative,
  )
  for (const [label, pattern] of [
    ['dynamic Function constructor', /(?:\bnew\s+)?\bFunction\s*\(/u],
    ['SharedArrayBuffer', /SharedArrayBuffer/u],
    ['Atomics', /\bAtomics\b/u],
    ['pthread', /pthread/iu],
  ]) {
    if (pattern.test(patched)) throw new Error(`CSP patch left ${label} in ${relative}`)
  }
  if (/https?:\/\//u.test(patched)) throw new Error(`CSP patch left a remote URL fallback in ${relative}`)
  return patched
}

function patchOnnxRuntimeWasmBundle(source, relative) {
  let patched = replaceExactlyOnce(
    source,
    'else if(t instanceof ArrayBuffer||typeof SharedArrayBuffer<"u"&&t instanceof SharedArrayBuffer){',
    'else if(t instanceof ArrayBuffer){',
    relative,
  )
  patched = replaceExactlyOnce(
    patched,
    'let o="ort-wasm-simd-threaded.mjs",r=e??Ir(o,t),a=!!1&&n&&r&&!Xe(r,t),s=a?await Ht(r):r??Pr(o,t);',
    'let o="ort-wasm-simd.mjs",r=e??Ir(o,t),a=!1,s=r??Pr(o,t);',
    relative,
  )
  patched = replaceExactlyOnce(
    patched,
    'Br=()=>{if(typeof SharedArrayBuffer>"u")return!1;try{return typeof MessageChannel<"u"&&new MessageChannel().port1.postMessage(new SharedArrayBuffer(1)),WebAssembly.validate(new Uint8Array([0,97,115,109,1,0,0,0,1,4,1,96,0,0,3,2,1,0,5,4,1,3,1,1,10,11,1,9,0,65,0,254,16,2,0,26,11]))}catch{return!1}}',
    'Br=()=>!1',
    relative,
  )
  if (/(?:SharedArrayBuffer|Atomics|pthread)/u.test(patched)) {
    throw new Error(`CSP patch left a threaded primitive in ${relative}`)
  }
  return patched
}

function replaceDelimitedExactlyOnce(source, start, end, replacement, relative) {
  const startIndex = source.indexOf(start)
  if (startIndex < 0 || source.indexOf(start, startIndex + start.length) >= 0) {
    throw new Error(`Expected exactly one audited CSP patch start in ${relative}`)
  }
  const endIndex = source.indexOf(end, startIndex + start.length)
  if (endIndex < 0) throw new Error(`Expected an audited CSP patch end in ${relative}`)
  return `${source.slice(0, startIndex)}${replacement}${source.slice(endIndex)}`
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}
