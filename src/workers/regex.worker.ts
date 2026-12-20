/// <reference lib="webworker" />

import { executeRegex, type RegexExecutionRequest } from '../utils/regex-tester'

const scope: DedicatedWorkerGlobalScope = self as DedicatedWorkerGlobalScope

scope.addEventListener('message', (event: MessageEvent<RegexExecutionRequest>) => {
  scope.postMessage(executeRegex(event.data))
})
