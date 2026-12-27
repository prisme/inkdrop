// src/core/consts.ts
var realtimeBpmProcessorName = "realtime-bpm-processor";
var startThreshold = 0.95;
var minValidThreshold = 0.2;
var minPeaks = 15;
var requiredPeaks = minPeaks + 1;
var thresholdStep = 0.05;
var levelPercentile = 98;
var silenceFloor = 31622776601683794e-20;
var lowpassFrequency = 200;
var lowpassQ = 1;
var minBpmRange = 90;
var maxBpmRange = 180;
var maxTempoRangeBpm = 2 ** 31 - 1;
var peakSkipDuration = 0.25;
var peaksMinSampleRate = 2;
var tempogramMinSampleRate = 122.97509238026915;
var maxIntervalComparisons = 10;

// src/generated-processor.ts
var realtimeBpmProcessor = '// src/core/consts.ts\nvar realtimeBpmProcessorName = "realtime-bpm-processor";\nvar startThreshold = 0.95;\nvar minValidThreshold = 0.2;\nvar minPeaks = 15;\nvar requiredPeaks = minPeaks + 1;\nvar thresholdStep = 0.05;\nvar maxKeptPeaks = 256;\nvar minBpmRange = 90;\nvar maxBpmRange = 180;\nvar maxTempoRangeBpm = 2 ** 31 - 1;\nvar peakSkipDuration = 0.25;\nvar peaksMinSampleRate = 2;\nvar tempogramMinSampleRate = 122.97509238026915;\nvar maxIntervalComparisons = 10;\nvar defaultBufferSize = 4096;\nvar stableWarmUpSeconds = 10;\nvar defaultMuteTimeInIndexes = 1e4;\n\n// src/core/utils.ts\nvar thresholdDecimals = 1e9;\nfunction thresholdLadder(minValidThreshold2, startThreshold2, thresholdStep2) {\n  const rungs = [];\n  const maxRungs = Math.max(1, Math.ceil(startThreshold2 / thresholdStep2));\n  for (let n = 1; n <= maxRungs; n++) {\n    const threshold = Math.round((startThreshold2 - n * thresholdStep2) * thresholdDecimals) / thresholdDecimals;\n    rungs.push(threshold);\n    if (threshold <= minValidThreshold2) {\n      break;\n    }\n  }\n  return rungs;\n}\nasync function descendingOverThresholds(onThreshold, minValidThreshold2 = minValidThreshold, startThreshold2 = startThreshold, thresholdStep2 = thresholdStep) {\n  for (const threshold of thresholdLadder(minValidThreshold2, startThreshold2, thresholdStep2)) {\n    const shouldExit = await onThreshold(threshold);\n    if (shouldExit) {\n      break;\n    }\n  }\n}\nfunction generateThresholdMap(initialValueFactory, minValidThreshold2 = minValidThreshold, startThreshold2 = startThreshold, thresholdStep2 = thresholdStep) {\n  const object = {};\n  for (const threshold of thresholdLadder(minValidThreshold2, startThreshold2, thresholdStep2)) {\n    object[threshold.toString()] = initialValueFactory();\n  }\n  return object;\n}\nfunction generateValidPeaksModel(minValidThreshold2 = minValidThreshold, startThreshold2 = startThreshold, thresholdStep2 = thresholdStep) {\n  return generateThresholdMap(\n    () => [],\n    minValidThreshold2,\n    startThreshold2,\n    thresholdStep2\n  );\n}\nfunction generateNextIndexPeaksModel(minValidThreshold2 = minValidThreshold, startThreshold2 = startThreshold, thresholdStep2 = thresholdStep) {\n  return generateThresholdMap(\n    () => 0,\n    minValidThreshold2,\n    startThreshold2,\n    thresholdStep2\n  );\n}\nfunction chunkAggregator(bufferSize = defaultBufferSize) {\n  const buffer = new Float32Array(bufferSize);\n  let bytesWritten = 0;\n  return function(pcmData) {\n    if (bytesWritten >= bufferSize) {\n      bytesWritten = 0;\n    }\n    const writable = Math.min(pcmData.length, bufferSize - bytesWritten);\n    buffer.set(pcmData.subarray(0, writable), bytesWritten);\n    bytesWritten += writable;\n    const full = bytesWritten >= bufferSize;\n    return {\n      isBufferFull: full,\n      // Full case: return the shared buffer (safe because RealTimeBpmProcessor\'s\n      // analysisInProgress guard prevents a second analyzeChunk from reading\n      // the buffer while a new chunk is being written).\n      // Partial case: zero-copy view matching the written length.\n      buffer: full ? buffer : buffer.subarray(0, bytesWritten),\n      bufferSize\n    };\n  };\n}\nfunction computeIndexesToSkip(durationSeconds, sampleRate2) {\n  return Math.round(durationSeconds * sampleRate2);\n}\n\n// src/core/kick-detector.ts\nvar kickTuning = Object.freeze({\n  lowHz: 30,\n  highHz: 150,\n  hopSeconds: 25e-4,\n  windowSeconds: 0.01,\n  confirmSeconds: 75e-4,\n  referenceSeconds: 0.06,\n  riseDb: 10.5,\n  gateDb: 6,\n  floorDb: -60,\n  memorySeconds: 3.5,\n  refractorySeconds: 0.08\n});\nvar kickFundamentalHz = 60;\nvar section = (b0, b1, b2, a1, a2) => ({ b0, b1, b2, a1, a2, x1: 0, x2: 0, y1: 0, y2: 0 });\nfunction lowpass(cutoff, sampleRate2) {\n  const w0 = 2 * Math.PI * cutoff / sampleRate2;\n  const alpha = Math.sin(w0) / Math.SQRT2;\n  const cos = Math.cos(w0);\n  const a0 = 1 + alpha;\n  return section((1 - cos) / 2 / a0, (1 - cos) / a0, (1 - cos) / 2 / a0, -2 * cos / a0, (1 - alpha) / a0);\n}\nfunction highpass(cutoff, sampleRate2) {\n  const k = Math.tan(Math.PI * cutoff / sampleRate2);\n  return section(1 / (1 + k), -1 / (1 + k), 0, (k - 1) / (k + 1), 0);\n}\nfunction run(s, x) {\n  const y = s.b0 * x + s.b1 * s.x1 + s.b2 * s.x2 - s.a1 * s.y1 - s.a2 * s.y2;\n  s.x2 = s.x1;\n  s.x1 = x;\n  s.y2 = s.y1;\n  s.y1 = y;\n  return y;\n}\nfunction rest(s) {\n  s.x1 = 0;\n  s.x2 = 0;\n  s.y1 = 0;\n  s.y2 = 0;\n}\nfunction phase(s, w) {\n  const re = (b0, b1, b2) => b0 + b1 * Math.cos(w) + b2 * Math.cos(2 * w);\n  const im = (b1, b2) => -(b1 * Math.sin(w) + b2 * Math.sin(2 * w));\n  return Math.atan2(im(s.b1, s.b2), re(s.b0, s.b1, s.b2)) - Math.atan2(im(s.a1, s.a2), re(1, s.a1, s.a2));\n}\nfunction groupDelay(sections, frequency, sampleRate2) {\n  const w = 2 * Math.PI * frequency / sampleRate2;\n  const dw = 1e-6;\n  const total = (at) => sections.reduce((sum, s) => sum + phase(s, at), 0);\n  let difference = total(w + dw) - total(w);\n  difference -= 2 * Math.PI * Math.round(difference / (2 * Math.PI));\n  return -difference / dw / sampleRate2;\n}\nvar fromDb = (db) => 10 ** (db / 10);\nfunction createKickDetector(sampleRate2, overrides = {}) {\n  const tuning = { ...kickTuning, ...overrides };\n  const top = Math.min(tuning.highHz, sampleRate2 / 4);\n  const sections = [highpass(Math.min(tuning.lowHz, top / 2), sampleRate2), lowpass(top, sampleRate2), lowpass(top, sampleRate2)];\n  const delay = groupDelay(sections, kickFundamentalHz, sampleRate2);\n  const hop = Math.max(1, Math.round(tuning.hopSeconds * sampleRate2));\n  const windowHops = Math.max(1, Math.round(tuning.windowSeconds * sampleRate2 / hop));\n  const confirmHops = Math.max(1, Math.round(tuning.confirmSeconds * sampleRate2 / hop));\n  const referenceHops = Math.max(1, Math.round(tuning.referenceSeconds * sampleRate2 / hop));\n  const size = referenceHops + windowHops + confirmHops + 1;\n  const ring = new Float64Array(size);\n  const peaks = new Float64Array(size);\n  const rise = fromDb(tuning.riseDb);\n  const gate = fromDb(-tuning.gateDb);\n  const floor = fromDb(tuning.floorDb) / 2;\n  const refractoryHops = Math.ceil(tuning.refractorySeconds * sampleRate2 / hop);\n  const memoryHops = Math.round(tuning.memorySeconds * sampleRate2 / hop);\n  const remembered = Math.floor(memoryHops / refractoryHops) + 1;\n  const kickHops = new Float64Array(remembered).fill(-Infinity);\n  const kickPeaks = new Float64Array(remembered);\n  const jumpHops = new Float64Array(remembered).fill(-Infinity);\n  const jumpPeaks = new Float64Array(remembered);\n  let sum = 0;\n  let peak = 0;\n  let inHop = 0;\n  let hops = 0;\n  let judgedFrom = size;\n  let kicksHeard = 0;\n  let jumpsKept = 0;\n  let lastKick = 0;\n  let sinceKick = refractoryHops;\n  let wasAbove = false;\n  function loudest() {\n    let most = 0;\n    for (let k = 0; k < remembered; k += 1) {\n      if (hops - kickHops[k] <= memoryHops) {\n        most = Math.max(most, kickPeaks[k]);\n      }\n    }\n    return most;\n  }\n  function repeats(own) {\n    for (let k = 0; k < remembered; k += 1) {\n      if (hops - jumpHops[k] <= memoryHops && jumpPeaks[k] > gate * own && own > gate * jumpPeaks[k]) {\n        return true;\n      }\n    }\n    return false;\n  }\n  function loudEnough(own, most) {\n    if (most > 0 || kicksHeard === 0) {\n      return own > gate * most;\n    }\n    return own > gate * lastKick || repeats(own);\n  }\n  function settle() {\n    sections.forEach(rest);\n    ring.fill(0);\n    peaks.fill(0);\n    sum = 0;\n    peak = 0;\n    inHop = 0;\n    wasAbove = false;\n    judgedFrom = hops + size;\n  }\n  const energy = (back) => ring[(hops - back) % size];\n  function windowAt(back) {\n    let total = 0;\n    for (let i = back; i < back + windowHops; i += 1) {\n      total += energy(i);\n    }\n    return total / windowHops;\n  }\n  function judge() {\n    sinceKick += 1;\n    if (hops < judgedFrom) {\n      return null;\n    }\n    const onsetBack = confirmHops + 1;\n    let before = 0;\n    for (let back = onsetBack + windowHops; back < size + 1; back += 1) {\n      before += energy(back);\n    }\n    before /= size - onsetBack - windowHops + 1;\n    const threshold = rise * before;\n    const onset = windowAt(onsetBack);\n    const level = windowAt(1);\n    const first = !wasAbove;\n    wasAbove = onset > threshold;\n    if (!wasAbove || !first || sinceKick < refractoryHops || level <= threshold || level <= floor) {\n      return null;\n    }\n    const entered = Math.min(1, Math.max(0, (onset - before) / (level - before)));\n    let own = 0;\n    for (let back = 1; back <= onsetBack + windowHops; back += 1) {\n      own = Math.max(own, peaks[(hops - back) % size]);\n    }\n    own *= own;\n    const most = loudest();\n    if (!loudEnough(own, most)) {\n      jumpHops[jumpsKept % remembered] = hops;\n      jumpPeaks[jumpsKept % remembered] = own;\n      jumpsKept += 1;\n      return null;\n    }\n    sinceKick = 0;\n    kickHops[kicksHeard % remembered] = hops;\n    kickPeaks[kicksHeard % remembered] = own;\n    kicksHeard += 1;\n    lastKick = own;\n    return { strength: Math.sqrt(own / Math.max(most, own)), entered };\n  }\n  return {\n    process(samples, startTime, onKick) {\n      for (let i = 0; i < samples.length; i += 1) {\n        let y = samples[i];\n        for (let k = 0; k < sections.length; k += 1) {\n          y = run(sections[k], y);\n        }\n        sum += y * y;\n        peak = Math.max(peak, Math.abs(y));\n        inHop += 1;\n        if (inHop < hop) {\n          continue;\n        }\n        ring[hops % size] = sum / hop;\n        peaks[hops % size] = peak;\n        hops += 1;\n        if (!Number.isFinite(sum)) {\n          settle();\n        }\n        sum = 0;\n        peak = 0;\n        inHop = 0;\n        const kick = judge();\n        if (kick !== null) {\n          const onsetEnd = i + 1 - confirmHops * hop;\n          const start = onsetEnd - kick.entered * windowHops * hop;\n          onKick(startTime + start / sampleRate2 - delay, Math.min(1, kick.strength));\n        }\n      }\n    },\n    reset() {\n      hops = 0;\n      settle();\n      kickHops.fill(-Infinity);\n      jumpHops.fill(-Infinity);\n      kicksHeard = 0;\n      jumpsKept = 0;\n      lastKick = 0;\n      sinceKick = refractoryHops;\n    }\n  };\n}\n\n// src/core/sample-clock.ts\nvar windowSeconds = 1;\nvar toleranceSeconds = 0.02;\nvar longestOwedSeconds = 2;\nvar pauseSeconds = 0.5;\nvar behindShare = 0.05;\nvar windowsToRecover = 3;\nvar queueGapSeconds = 0.05;\nvar followWithinSeconds = 0.3;\nvar windowsToGoBlind = 3;\nvar lostToStartOverSeconds = 0.3;\nvar windowsToNotice = 3;\nfunction createSampleClock(sampleRate2) {\n  const windowFrames = windowSeconds * sampleRate2;\n  const tolerance = toleranceSeconds * sampleRate2;\n  const longestOwed = longestOwedSeconds * sampleRate2;\n  const pause = pauseSeconds * sampleRate2;\n  const blindAfter = windowsToGoBlind * windowFrames;\n  const lostToStartOver = lostToStartOverSeconds * sampleRate2;\n  const notice = windowsToNotice * windowFrames;\n  const queueGap = queueGapSeconds * sampleRate2;\n  const followWithin = followWithinSeconds * sampleRate2;\n  let offset = null;\n  let starting = true;\n  let queued = 0;\n  let renderedAtQueued = 0;\n  let rendered = 0;\n  let smallest = Number.POSITIVE_INFINITY;\n  let credited = 0;\n  let owed = 0;\n  let pace = 0;\n  let accrued = 0;\n  let renderedInWindow = 0;\n  let lastDelivered = Number.NEGATIVE_INFINITY;\n  let renderedAtLastDelivered = 0;\n  let paused = false;\n  let behind = false;\n  let cleanWindows = 0;\n  let renderedAtLastReport = null;\n  let renderedAtLock = null;\n  let lockPrecedesLoss = false;\n  let lostSinceForgotten = 0;\n  let mustStartOver = false;\n  function startOver() {\n    offset = null;\n    starting = true;\n    queued = 0;\n    lastDelivered = Number.NEGATIVE_INFINITY;\n    paused = false;\n    credited = 0;\n    owed = 0;\n    smallest = Number.POSITIVE_INFINITY;\n  }\n  function takeOffset(delivered) {\n    if (offset === null) {\n      queued = 1;\n      renderedAtQueued = rendered;\n      return delivered - rendered;\n    }\n    if (!starting) {\n      return offset;\n    }\n    const since = rendered - renderedAtQueued;\n    if (since < queueGap) {\n      queued += 1;\n      renderedAtQueued = rendered;\n      return Math.max(offset, delivered - rendered);\n    }\n    starting = false;\n    return queued >= 2 && since <= followWithin ? Math.max(offset, delivered - rendered) : offset;\n  }\n  function settle() {\n    const gained = smallest - credited;\n    if (gained > longestOwed) {\n      startOver();\n      return gained;\n    }\n    if (gained >= tolerance) {\n      owed = Math.min(longestOwed, owed + gained);\n      credited += gained;\n      return gained;\n    }\n    return 0;\n  }\n  function judge(lost) {\n    lostSinceForgotten += lost;\n    if (lost >= behindShare * renderedInWindow) {\n      if (!behind) {\n        lockPrecedesLoss = renderedAtLock !== null && rendered - renderedAtLock >= notice;\n      }\n      behind = true;\n      cleanWindows = 0;\n    } else if (behind) {\n      cleanWindows += 1;\n      behind = cleanWindows < windowsToRecover;\n    }\n    if (behind && !lockPrecedesLoss && lostSinceForgotten >= lostToStartOver) {\n      mustStartOver = true;\n    }\n  }\n  function closeWindow() {\n    if (smallest !== Number.POSITIVE_INFINITY) {\n      judge(settle());\n    }\n    pace = owed / renderedInWindow;\n    smallest = Number.POSITIVE_INFINITY;\n    renderedInWindow = 0;\n  }\n  function isBlind() {\n    return renderedAtLastReport !== null && rendered - renderedAtLastReport > blindAfter;\n  }\n  function forget() {\n    renderedAtLock = null;\n    lockPrecedesLoss = false;\n    lostSinceForgotten = 0;\n    mustStartOver = false;\n  }\n  return {\n    observe(deliveredSeconds) {\n      const delivered = deliveredSeconds * sampleRate2;\n      if (!Number.isFinite(delivered) || delivered < 0) {\n        return;\n      }\n      renderedAtLastReport = rendered;\n      if (delivered < lastDelivered) {\n        startOver();\n      }\n      offset = takeOffset(delivered);\n      if (delivered > lastDelivered) {\n        if (paused) {\n          offset = delivered - rendered - credited;\n          smallest = Number.POSITIVE_INFINITY;\n          paused = false;\n        }\n        lastDelivered = delivered;\n        renderedAtLastDelivered = rendered;\n      } else if (rendered - renderedAtLastDelivered > pause) {\n        paused = true;\n      }\n      if (paused) {\n        return;\n      }\n      const deficit = delivered - offset - rendered;\n      smallest = Math.min(smallest, deficit);\n    },\n    advance(frames) {\n      rendered += frames;\n      renderedInWindow += frames;\n      if (renderedInWindow >= windowFrames) {\n        closeWindow();\n      }\n      accrued = Math.min(accrued + pace * frames, Math.max(owed, frames));\n      if (accrued >= frames && owed >= frames) {\n        accrued -= frames;\n        owed -= frames;\n        return true;\n      }\n      return false;\n    },\n    isBehind: () => behind,\n    isLosing: () => behind || isBlind(),\n    offerLock() {\n      if (behind || isBlind()) {\n        mustStartOver = true;\n        return false;\n      }\n      renderedAtLock = rendered;\n      return true;\n    },\n    takeStartOver() {\n      if (!mustStartOver || behind || isBlind()) {\n        return false;\n      }\n      forget();\n      return true;\n    },\n    forget\n  };\n}\n\n// src/contract/types.ts\nvar PROTOCOL = Object.freeze({ major: 1, minor: 0 });\nvar RELATION_TOLERANCE = 0.02;\nvar HYSTERESIS = Object.freeze({\n  lockBand: 0.02,\n  lockAfterSeconds: 8,\n  unlockBand: 0.04,\n  unlockAfterSeconds: 2,\n  pulseLostAfterSeconds: 2\n});\n\n// src/contract/protocol.ts\nvar isCount = (value) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;\nfunction compatibleProtocol(value, own = PROTOCOL) {\n  if (typeof value !== "object" || value === null) {\n    return null;\n  }\n  const { major, minor } = value;\n  return isCount(major) && isCount(minor) && major === own.major ? { major, minor } : null;\n}\nvar mayAddTypes = (peer, own = PROTOCOL) => peer.minor > own.minor;\nfunction describeProtocol(value) {\n  const known = typeof value === "object" && value !== null ? value : null;\n  return known !== null && isCount(known.major) && isCount(known.minor) ? `${known.major}.${known.minor}` : JSON.stringify(value) ?? "none";\n}\nvar ownProtocol = `${PROTOCOL.major}.${PROTOCOL.minor}`;\n\n// src/contract/transitions.ts\nvar active = ["listening", "settling", "locked"];\nvar TRANSITIONS = [\n  { from: "listening", to: "settling", reason: "first-reading", source: "engine" },\n  { from: "settling", to: "locked", reason: "locked", source: "engine" },\n  { from: "locked", to: "settling", reason: "unlocked", source: "engine" },\n  ...["pulse-lost", "audio-lost", "tempo-changed"].flatMap((reason) => [\n    { from: "settling", to: "listening", reason, source: "engine" },\n    { from: "locked", to: "listening", reason, source: "engine" }\n  ]),\n  { from: "listening", to: "listening", reason: "audio-lost", source: "engine" },\n  ...active.map((from) => ({ from, to: "listening", reason: "reset", source: "caller" })),\n  ...active.map((from) => ({ from, to: "stopped", reason: "stopped", source: "caller" })),\n  ...active.map((from) => ({ from, to: "stopped", reason: "failed", source: "fault" }))\n];\nfunction relationTo(top, bpm) {\n  const near = (target) => Math.abs(bpm - target) <= target * RELATION_TOLERANCE;\n  if (near(top / 2)) {\n    return "half";\n  }\n  return near(top * 2) ? "double" : "other";\n}\n\n// src/core/calibration.ts\nvar MEASURED_TEMPO_RANGE = Object.freeze({ min: 90, max: 180 });\nfunction bandOf(bpm) {\n  if (bpm < 140) {\n    return "from90";\n  }\n  return bpm < 165 ? "from140" : "from165";\n}\nvar CALIBRATION = Object.freeze({\n  tempogram: {\n    all: [\n      [0.028638, 0.20051],\n      [0.055144, 0.372585],\n      [0.097521, 0.575647],\n      [0.149595, 0.635569],\n      [0.20161, 0.690485],\n      [0.249703, 0.72767],\n      [0.295928, 0.762304],\n      [0.341343, 0.765585],\n      [0.385679, 0.799125],\n      [0.429153, 0.835641],\n      [0.470513, 0.845789],\n      [0.511768, 0.869486],\n      [0.553363, 0.884798],\n      [0.595264, 0.895735],\n      [0.638504, 0.910317],\n      [0.681735, 0.915421],\n      [0.725551, 0.919825],\n      [0.772671, 0.936566],\n      [0.825921, 0.944951],\n      [0.89822, 0.951513]\n    ],\n    bands: {\n      from140: [\n        [0.033034, 0.33474],\n        [0.070347, 0.6],\n        [0.119277, 0.732771],\n        [0.172728, 0.746835],\n        [0.221609, 0.808451],\n        [0.267829, 0.831224],\n        [0.314113, 0.845288],\n        [0.356172, 0.871921],\n        [0.396377, 0.871921],\n        [0.434812, 0.907042],\n        [0.471061, 0.931083],\n        [0.505789, 0.939479],\n        [0.542801, 0.939479],\n        [0.584486, 0.947257],\n        [0.624045, 0.947257],\n        [0.663255, 0.960563],\n        [0.705149, 0.964838],\n        [0.749939, 0.964838],\n        [0.800818, 0.971147],\n        [0.875589, 0.971147]\n      ],\n      from165: [\n        [0.025208, 0.107843],\n        [0.03957, 0.230392],\n        [0.060399, 0.323529],\n        [0.092567, 0.338235],\n        [0.135659, 0.367647],\n        [0.181557, 0.5],\n        [0.223155, 0.5],\n        [0.257036, 0.5],\n        [0.290288, 0.5],\n        [0.323952, 0.5],\n        [0.358273, 0.519608],\n        [0.396653, 0.607843],\n        [0.434505, 0.644608],\n        [0.473727, 0.644608],\n        [0.518908, 0.671569],\n        [0.562945, 0.720588],\n        [0.60891, 0.735294],\n        [0.668028, 0.77451],\n        [0.745682, 0.872549],\n        [0.853984, 0.872549]\n      ]\n    }\n  },\n  peaks: {\n    all: [\n      [0.049989, 0.185357],\n      [0.063145, 0.222892],\n      [0.072474, 0.267501],\n      [0.08232, 0.352641],\n      [0.093329, 0.44393],\n      [0.105524, 0.544738],\n      [0.116928, 0.613531],\n      [0.130731, 0.671918],\n      [0.145092, 0.692771],\n      [0.161133, 0.753012],\n      [0.177844, 0.798795],\n      [0.19531, 0.81696],\n      [0.214063, 0.830862],\n      [0.233928, 0.855355],\n      [0.257586, 0.890176],\n      [0.283525, 0.914041],\n      [0.315376, 0.914041],\n      [0.349677, 0.923077],\n      [0.402366, 0.952028],\n      [0.460666, 0.952028]\n    ],\n    bands: {\n      from90: [\n        [0.050458, 0.131043],\n        [0.06287, 0.155952],\n        [0.071476, 0.21056],\n        [0.080422, 0.259707],\n        [0.090315, 0.323791],\n        [0.102045, 0.446849],\n        [0.114534, 0.545165],\n        [0.127676, 0.612985],\n        [0.142688, 0.650763],\n        [0.159642, 0.708015],\n        [0.17782, 0.786123],\n        [0.195999, 0.81743],\n        [0.215531, 0.839593],\n        [0.236985, 0.87341],\n        [0.261563, 0.900064],\n        [0.288806, 0.928731],\n        [0.322089, 0.928731],\n        [0.357312, 0.942748],\n        [0.410527, 0.95226],\n        [0.463758, 0.95229]\n      ],\n      from140: [\n        [0.049556, 0.37037],\n        [0.06546, 0.537118],\n        [0.07873, 0.636166],\n        [0.092901, 0.775599],\n        [0.104952, 0.801743],\n        [0.115942, 0.846783],\n        [0.129333, 0.846783],\n        [0.141899, 0.846783],\n        [0.15554, 0.846783],\n        [0.168455, 0.893636],\n        [0.183293, 0.893636],\n        [0.199214, 0.893636],\n        [0.215719, 0.893636],\n        [0.233491, 0.893636],\n        [0.253891, 0.924796],\n        [0.276331, 0.924796],\n        [0.304078, 0.924796],\n        [0.333819, 0.924796],\n        [0.380988, 0.954148],\n        [0.449856, 0.980392]\n      ],\n      from165: [\n        [0.046601, 0.21875],\n        [0.059947, 0.275591],\n        [0.070681, 0.275591],\n        [0.080616, 0.421875],\n        [0.09109, 0.4375],\n        [0.102163, 0.468504],\n        [0.111915, 0.468504],\n        [0.122919, 0.476562],\n        [0.134567, 0.561659],\n        [0.146673, 0.561659],\n        [0.160881, 0.561659],\n        [0.17397, 0.561659],\n        [0.189685, 0.561659],\n        [0.207642, 0.561659],\n        [0.225608, 0.561659],\n        [0.247324, 0.609375],\n        [0.277984, 0.670588],\n        [0.313866, 0.670588],\n        [0.36136, 0.779528],\n        [0.439176, 0.804688]\n      ]\n    }\n  }\n});\nfunction read(table, raw) {\n  const first = table[0];\n  if (raw <= first[0]) {\n    return first[1];\n  }\n  for (let i = 1; i < table.length; i += 1) {\n    const [x1, y1] = table[i];\n    if (raw <= x1) {\n      const [x0, y0] = table[i - 1];\n      return y0 + (y1 - y0) * (raw - x0) / (x1 - x0);\n    }\n  }\n  return table[table.length - 1][1];\n}\nfunction isMeasuredTempoRange(tempoRange) {\n  return tempoRange.min === MEASURED_TEMPO_RANGE.min && tempoRange.max === MEASURED_TEMPO_RANGE.max;\n}\nfunction calibrate(engine, raw, bpm, tempoRange) {\n  if (!isMeasuredTempoRange(tempoRange)) {\n    return null;\n  }\n  if (!(bpm >= MEASURED_TEMPO_RANGE.min && bpm <= MEASURED_TEMPO_RANGE.max)) {\n    return null;\n  }\n  const mapping = CALIBRATION[engine];\n  const score = Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0;\n  return read(mapping.bands[bandOf(bpm)] ?? mapping.all, score);\n}\n\n// src/core/tempo.ts\nasync function computeBpm({\n  audioSampleRate,\n  data,\n  tempoRange\n}) {\n  let hasPeaks = false;\n  let foundThreshold = minValidThreshold;\n  await descendingOverThresholds(async (threshold) => {\n    if (hasPeaks) {\n      return true;\n    }\n    if (data[threshold] && data[threshold].length >= requiredPeaks) {\n      hasPeaks = true;\n      foundThreshold = threshold;\n    }\n    return false;\n  });\n  if (hasPeaks && foundThreshold) {\n    const intervals = identifyIntervals(data[foundThreshold]);\n    const tempos = groupByTempo({ audioSampleRate, intervalCounts: intervals, tempoRange });\n    const candidates = getTopCandidates(tempos);\n    return { bpm: candidates, threshold: foundThreshold };\n  }\n  return {\n    bpm: [],\n    threshold: foundThreshold\n  };\n}\nfunction computeProgress(data) {\n  const mostPeaks = Math.max(0, ...Object.values(data).map((peaks) => peaks.length));\n  return Math.min(mostPeaks, requiredPeaks) / requiredPeaks;\n}\nfunction getTopCandidates(candidates, length = 5) {\n  return candidates.sort((a, b) => b.count - a.count).slice(0, length);\n}\nfunction identifyIntervals(peaks) {\n  const intervals = [];\n  for (let n = 0; n < peaks.length; n++) {\n    for (let i = 1; i < maxIntervalComparisons; i++) {\n      const peakIndex = n + i;\n      if (peakIndex >= peaks.length) {\n        break;\n      }\n      const interval = peaks[peakIndex] - peaks[n];\n      const foundInterval = intervals.find(\n        (intervalCount) => intervalCount.interval === interval\n      );\n      if (foundInterval) {\n        const index = intervals.indexOf(foundInterval);\n        intervals[index] = {\n          interval: foundInterval.interval,\n          count: foundInterval.count + 1\n        };\n      } else {\n        intervals.push({\n          interval,\n          count: 1\n        });\n      }\n    }\n  }\n  return intervals;\n}\nvar tempoRangeKeys = Object.freeze(["min", "max"]);\nfunction resolveTempoRange(tempoRange) {\n  if (tempoRange === void 0) {\n    return { min: minBpmRange, max: maxBpmRange };\n  }\n  const allowed = tempoRangeKeys;\n  const refused = typeof tempoRange === "object" && tempoRange !== null && !Array.isArray(tempoRange) ? Object.keys(tempoRange).find((key) => !allowed.includes(key)) : void 0;\n  if (refused !== void 0) {\n    throw new TypeError(`Invalid tempoRange: it takes only ${tempoRangeKeys.join(" and ")}, not ${refused}.`);\n  }\n  const min = tempoRange?.min;\n  const max = tempoRange?.max;\n  const isPositiveFinite = (value) => typeof value === "number" && Number.isFinite(value) && value > 0;\n  if (!isPositiveFinite(min) || !isPositiveFinite(max)) {\n    throw new RangeError(\n      `Invalid tempoRange: min and max must be positive finite numbers (got min=${String(min)}, max=${String(max)}).`\n    );\n  }\n  if (max < min * 2) {\n    throw new RangeError(\n      `Invalid tempoRange: max (${max}) must be at least twice min (${min}) so that every tempo has an octave inside the range.`\n    );\n  }\n  if (max > maxTempoRangeBpm) {\n    throw new RangeError(`Invalid tempoRange: max (${max}) must be at most ${maxTempoRangeBpm} BPM.`);\n  }\n  if (!Number.isFinite(max / min)) {\n    throw new RangeError(`Invalid tempoRange: max / min (${max} / ${min}) is too large, past the largest finite number.`);\n  }\n  return { min, max };\n}\nfunction groupByTempo({\n  audioSampleRate,\n  intervalCounts,\n  tempoRange\n}) {\n  const { min, max } = resolveTempoRange(tempoRange);\n  const groups = /* @__PURE__ */ new Map();\n  const acrossEdge = /* @__PURE__ */ new Map();\n  for (const intervalCount of intervalCounts) {\n    if (intervalCount.interval === 0) {\n      continue;\n    }\n    let foldedTempo = 60 / (Math.abs(intervalCount.interval) / audioSampleRate);\n    while (foldedTempo < min) {\n      foldedTempo *= 2;\n    }\n    while (foldedTempo > max) {\n      foldedTempo /= 2;\n    }\n    addVote(groups, foldedTempo, intervalCount.count);\n    if (foldedTempo * 2 > max) {\n      addVote(acrossEdge, foldedTempo * 2, intervalCount.count);\n    }\n    if (foldedTempo / 2 < min) {\n      addVote(acrossEdge, foldedTempo / 2, intervalCount.count);\n    }\n  }\n  return withConfidence(groups, acrossEdge);\n}\nfunction addVote(groups, tempo, count) {\n  const key = Math.round(tempo);\n  const votes = groups.get(key) ?? { count: 0, weightedSum: 0 };\n  groups.set(key, { count: votes.count + count, weightedSum: votes.weightedSum + count * tempo });\n}\nfunction withConfidence(groups, acrossEdge) {\n  let totalVotes = 0;\n  for (const { count } of groups.values()) {\n    totalVotes += count;\n  }\n  return [...groups].map(([tempo, { count }]) => {\n    const keys = [tempo - 1, tempo, tempo + 1];\n    const window = keys.map((key) => groups.get(key));\n    const support = window.reduce((sum, votes) => sum + (votes?.count ?? 0), 0);\n    const folded = [...window, ...keys.map((key) => acrossEdge.get(key))];\n    const foldedSupport = folded.reduce((sum, votes) => sum + (votes?.count ?? 0), 0);\n    const weightedSum = folded.reduce((sum, votes) => sum + (votes?.weightedSum ?? 0), 0);\n    return {\n      tempo,\n      // A group of zero-count votes has no mean: its whole BPM is all there is\n      exact: foldedSupport > 0 ? weightedSum / foldedSupport : tempo,\n      count,\n      confidence: totalVotes > 0 ? support / totalVotes : 0\n    };\n  });\n}\n\n// src/core/tempogram.ts\nvar defaultTempogramTuning = {\n  frameRate: 100,\n  bands: [30, 200, 500, 1500, 4e3, 1e4],\n  compression: 1e3,\n  localMeanSeconds: 0.5,\n  windowSeconds: 8,\n  warmupSeconds: 4,\n  updateSeconds: 0.5,\n  combBeats: 4,\n  halfLifeSeconds: 16,\n  halfBeatPenalty: 0,\n  thirdBeatPenalty: 0.3,\n  priorBpm: 80,\n  priorOctaves: 1.7,\n  // The contract\'s lock band and dwell time: the tempogram\'s stable rule is what they were taken from\n  stableSeconds: HYSTERESIS.lockAfterSeconds,\n  stableAgreement: 0.8,\n  stableTolerance: HYSTERESIS.lockBand,\n  stableSalience: 0.15,\n  stableMargin: 1.25,\n  readingSalience: 0.02\n};\nvar defaultTempogramRange = { min: 90, max: 180 };\nvar gridRatio = 1.01;\nvar loudnessDecay = 0.9995;\nvar minimumLoudness = 0.05;\nvar smoothingWeights = [1 / 9, 2 / 9, 3 / 9, 2 / 9, 1 / 9];\nvar maxCandidates = 5;\nfunction createFft(size) {\n  const cosines = new Float64Array(size / 2);\n  const sines = new Float64Array(size / 2);\n  const reversed = new Uint32Array(size);\n  const bits = Math.log2(size);\n  for (let i = 0; i < size / 2; i += 1) {\n    cosines[i] = Math.cos(2 * Math.PI * i / size);\n    sines[i] = -Math.sin(2 * Math.PI * i / size);\n  }\n  for (let i = 0; i < size; i += 1) {\n    let value = 0;\n    for (let bit = 0; bit < bits; bit += 1) {\n      value = value << 1 | i >> bit & 1;\n    }\n    reversed[i] = value;\n  }\n  return function fft(re, im) {\n    for (let i = 0; i < size; i += 1) {\n      const j = reversed[i];\n      if (j > i) {\n        const swapped = re[i];\n        re[i] = re[j];\n        re[j] = swapped;\n        const swappedIm = im[i];\n        im[i] = im[j];\n        im[j] = swappedIm;\n      }\n    }\n    for (let half = 1; half < size; half *= 2) {\n      const step = size / (2 * half);\n      for (let start = 0; start < size; start += 2 * half) {\n        for (let k = 0; k < half; k += 1) {\n          const a = start + k;\n          const b = a + half;\n          const wr = cosines[k * step];\n          const wi = sines[k * step];\n          const tr = re[b] * wr - im[b] * wi;\n          const ti = re[b] * wi + im[b] * wr;\n          re[b] = re[a] - tr;\n          im[b] = im[a] - ti;\n          re[a] += tr;\n          im[a] += ti;\n        }\n      }\n    }\n  };\n}\nfunction tempogramFftSize(sampleRate2) {\n  return 2 ** Math.round(Math.log2(0.023 * sampleRate2));\n}\nfunction assertTempogramSampleRate(sampleRate2) {\n  if (!Number.isFinite(sampleRate2) || !(sampleRate2 >= tempogramMinSampleRate)) {\n    throw new RangeError(\n      `Invalid sample rate: ${sampleRate2}. The tempogram needs at least ${tempogramMinSampleRate} Hz, the lowest rate at which its FFT has a bin above DC.`\n    );\n  }\n}\nfunction createOnsetStage(sampleRate2, frameRate, tuning) {\n  const fftSize = tempogramFftSize(sampleRate2);\n  const bins = fftSize / 2;\n  const fft = createFft(fftSize);\n  const re = new Float64Array(fftSize);\n  const im = new Float64Array(fftSize);\n  const previousLog = new Float64Array(bins);\n  const nyquist = sampleRate2 / 2;\n  const edges = tuning.bands.map((hz) => Math.min(bins, Math.max(1, Math.round(hz / nyquist * bins))));\n  const bandCount = edges.length - 1;\n  const localMeans = new Float64Array(bandCount);\n  const meanStep = 1 / (tuning.localMeanSeconds * frameRate);\n  let loudness = minimumLoudness;\n  let hasPrevious = false;\n  function frame() {\n    im.fill(0);\n    fft(re, im);\n    let peak = 0;\n    let total = 0;\n    for (let bin = 1; bin < bins; bin += 1) {\n      const power = re[bin] * re[bin] + im[bin] * im[bin];\n      re[bin] = power;\n      peak = power > peak ? power : peak;\n      total += power;\n    }\n    if (!Number.isFinite(total)) {\n      return 0;\n    }\n    loudness = Math.max(Math.sqrt(peak), loudness * loudnessDecay, minimumLoudness);\n    const scale = tuning.compression / loudness;\n    let strength = 0;\n    for (let band = 0; band < bandCount; band += 1) {\n      const first = edges[band];\n      const end = edges[band + 1];\n      let flux = 0;\n      for (let bin = first; bin < end; bin += 1) {\n        const logarithm = Math.log(1 + scale * Math.sqrt(re[bin]));\n        const rise = logarithm - previousLog[bin];\n        previousLog[bin] = logarithm;\n        flux += rise > 0 ? rise : 0;\n      }\n      flux /= Math.max(1, end - first);\n      localMeans[band] += meanStep * (flux - localMeans[band]);\n      const novelty = flux - localMeans[band];\n      strength += novelty > 0 ? novelty : 0;\n    }\n    if (!hasPrevious) {\n      hasPrevious = true;\n      return 0;\n    }\n    return strength;\n  }\n  function reset() {\n    previousLog.fill(0);\n    localMeans.fill(0);\n    loudness = minimumLoudness;\n    hasPrevious = false;\n  }\n  return { frame, re, fftSize, reset };\n}\nfunction createTempoGrid(range, frameRate, tuning) {\n  const size = Math.floor(Math.log(range.max / range.min) / Math.log(gridRatio)) + 1;\n  const harmonics = tuning.combBeats;\n  const tempos = new Float64Array(size);\n  const prior = new Float64Array(size);\n  const lags = new Float64Array(size * harmonics);\n  const windowFrames = Math.round(tuning.windowSeconds * frameRate);\n  let maxLag = 0;\n  for (let i = 0; i < size; i += 1) {\n    const tempo = range.min * gridRatio ** i;\n    tempos[i] = tempo;\n    prior[i] = Math.exp(-0.5 * (Math.log2(tempo / tuning.priorBpm) / tuning.priorOctaves) ** 2);\n    for (let k = 0; k < harmonics; k += 1) {\n      const lag = (k + 1) * 60 * frameRate / tempo;\n      lags[i * harmonics + k] = lag;\n      maxLag = lag < windowFrames - 1 && lag > maxLag ? lag : maxLag;\n    }\n  }\n  return { tempos, prior, lags, harmonics, maxLag: Math.ceil(maxLag) + 1 };\n}\nfunction isLocalPeak(values, i) {\n  const left = i > 0 ? values[i - 1] : Number.NEGATIVE_INFINITY;\n  const right = i < values.length - 1 ? values[i + 1] : Number.NEGATIVE_INFINITY;\n  return values[i] > 0 && values[i] >= left && values[i] >= right;\n}\nfunction createTempogramDetector({\n  sampleRate: sampleRate2,\n  tempoRange,\n  tuning: overrides\n}) {\n  assertTempogramSampleRate(sampleRate2);\n  const tuning = { ...defaultTempogramTuning, ...overrides };\n  const hop = Math.round(sampleRate2 / tuning.frameRate);\n  const frameRate = sampleRate2 / hop;\n  const onset = createOnsetStage(sampleRate2, frameRate, tuning);\n  const grid = createTempoGrid(tempoRange ?? defaultTempogramRange, frameRate, tuning);\n  const { fftSize } = onset;\n  const hann = Float64Array.from({ length: fftSize }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / fftSize));\n  const samplesRing = new Float32Array(fftSize);\n  const windowFrames = Math.round(tuning.windowSeconds * frameRate);\n  const ossRing = new Float32Array(2 * windowFrames);\n  const recent = new Float64Array(smoothingWeights.length);\n  const centred = new Float64Array(windowFrames);\n  const autocorrelation = new Float64Array(grid.maxLag + 1);\n  const salience = new Float64Array(grid.tempos.length);\n  const accumulated = new Float64Array(grid.tempos.length);\n  const ranking = new Float64Array(grid.tempos.length);\n  const updateFrames = Math.max(1, Math.round(tuning.updateSeconds * frameRate));\n  const warmupFrames = Math.round(tuning.warmupSeconds * frameRate);\n  const memory = 0.5 ** (tuning.updateSeconds / tuning.halfLifeSeconds);\n  const agreementFrames = Math.max(1, Math.round(tuning.stableSeconds / tuning.updateSeconds));\n  const frameTempos = new Float64Array(agreementFrames);\n  let samplesWritten = 0;\n  let sinceHop = 0;\n  let frames = 0;\n  let accumulatedWeight = 0;\n  let tempogramFrames = 0;\n  let stableTempo = 0;\n  function computeOnsetStrength() {\n    const { re } = onset;\n    const position = samplesWritten % fftSize;\n    for (let i = 0; i < fftSize; i += 1) {\n      re[i] = samplesRing[(position + i) % fftSize] * hann[i];\n    }\n    return onset.frame();\n  }\n  function ingest(onsetStrength) {\n    recent[frames % recent.length] = onsetStrength;\n    let strength = 0;\n    for (let i = 0; i < recent.length; i += 1) {\n      strength += recent[(frames + recent.length - i) % recent.length] * smoothingWeights[i];\n    }\n    const slot = frames % windowFrames;\n    ossRing[slot] = strength;\n    ossRing[slot + windowFrames] = strength;\n    frames += 1;\n    return frames >= warmupFrames && (frames - warmupFrames) % updateFrames === 0 ? tempogramFrame() : null;\n  }\n  function correlationAt(lag) {\n    const low = Math.floor(lag);\n    return autocorrelation[low] + (lag - low) * (autocorrelation[low + 1] - autocorrelation[low]);\n  }\n  function computeSalience() {\n    const length = Math.min(frames, windowFrames);\n    const first = frames <= windowFrames ? 0 : frames % windowFrames;\n    let mean = 0;\n    for (let i = 0; i < length; i += 1) {\n      mean += ossRing[first + i];\n    }\n    mean /= length;\n    for (let i = 0; i < length; i += 1) {\n      centred[i] = ossRing[first + i] - mean;\n    }\n    const lagEnd = Math.min(grid.maxLag, length - 1);\n    for (let lag = 0; lag <= lagEnd; lag += 1) {\n      let sum = 0;\n      for (let i = lag; i < length; i += 1) {\n        sum += centred[i] * centred[i - lag];\n      }\n      autocorrelation[lag] = sum * length / (length - lag);\n    }\n    const energy = autocorrelation[0];\n    if (energy < 1e-12) {\n      return false;\n    }\n    const { lags, harmonics } = grid;\n    for (let i = 0; i < salience.length; i += 1) {\n      let sum = 0;\n      let weight = 0;\n      for (let k = 0; k < harmonics; k += 1) {\n        const lag = lags[i * harmonics + k];\n        if (lag >= lagEnd) {\n          break;\n        }\n        sum += correlationAt(lag);\n        weight += 1;\n      }\n      const comb = weight > 0 ? sum / (weight * energy) : 0;\n      const beat = lags[i * harmonics];\n      const between = tuning.halfBeatPenalty * correlationAt(beat / 2) + tuning.thirdBeatPenalty * correlationAt(beat / 3);\n      salience[i] = comb - (between > 0 ? between : 0) / energy;\n    }\n    return true;\n  }\n  function bestOf(values) {\n    let best = -1;\n    let bestValue = 0;\n    for (let i = 0; i < values.length; i += 1) {\n      const value = values[i] * grid.prior[i];\n      if (value > bestValue) {\n        bestValue = value;\n        best = i;\n      }\n    }\n    return best;\n  }\n  function accumulate() {\n    accumulatedWeight = accumulatedWeight * memory + 1;\n    for (let i = 0; i < accumulated.length; i += 1) {\n      const positive = salience[i] > 0 ? salience[i] : 0;\n      accumulated[i] = accumulated[i] * memory + positive;\n      ranking[i] = accumulated[i] / accumulatedWeight * grid.prior[i];\n    }\n  }\n  function refinedTempo(i) {\n    if (i === 0 || i === ranking.length - 1) {\n      return grid.tempos[i];\n    }\n    const denominator = ranking[i - 1] - 2 * ranking[i] + ranking[i + 1];\n    const offset = denominator === 0 ? 0 : 0.5 * (ranking[i - 1] - ranking[i + 1]) / denominator;\n    return grid.tempos[i] * gridRatio ** offset;\n  }\n  function collectCandidates() {\n    const peaks = [];\n    for (let i = 0; i < ranking.length; i += 1) {\n      if (isLocalPeak(ranking, i)) {\n        peaks.push(i);\n      }\n    }\n    return peaks.sort((a, b) => ranking[b] - ranking[a]).slice(0, maxCandidates).map((i) => ({\n      tempo: Math.round(refinedTempo(i)),\n      exact: refinedTempo(i),\n      count: Math.round(ranking[i] * 1e3),\n      confidence: Math.min(1, accumulated[i] / accumulatedWeight)\n    })).filter((candidate) => candidate.confidence >= tuning.readingSalience);\n  }\n  function agreesOverTime(tempo) {\n    if (tempogramFrames < agreementFrames) {\n      return false;\n    }\n    let agreeing = 0;\n    for (let i = 0; i < agreementFrames; i += 1) {\n      agreeing += Math.abs(frameTempos[i] - tempo) <= tuning.stableTolerance * tempo ? 1 : 0;\n    }\n    return agreeing >= tuning.stableAgreement * agreementFrames;\n  }\n  function tempogramFrame() {\n    if (!computeSalience()) {\n      frameTempos[tempogramFrames % agreementFrames] = 0;\n      tempogramFrames += 1;\n      stableTempo = 0;\n      return { candidates: [], isStable: false, isNewlyStable: false, frameTempo: 0, leads: false };\n    }\n    const frameBest = bestOf(salience);\n    const frameTempo = frameBest < 0 ? 0 : grid.tempos[frameBest];\n    frameTempos[tempogramFrames % agreementFrames] = frameTempo;\n    tempogramFrames += 1;\n    accumulate();\n    const candidates = collectCandidates();\n    const top = candidates[0];\n    const rival = candidates[1];\n    const leads = top !== void 0 && top.confidence >= tuning.stableSalience && (rival === void 0 || top.count >= tuning.stableMargin * rival.count);\n    const isStable = leads && agreesOverTime(top.tempo);\n    const isSameTempo = isStable && Math.abs(top.tempo - stableTempo) <= tuning.stableTolerance * top.tempo;\n    const isNewlyStable = isStable && !isSameTempo;\n    if (isNewlyStable) {\n      stableTempo = top.tempo;\n    }\n    return { candidates, isStable, isNewlyStable, frameTempo, leads };\n  }\n  function process(samples) {\n    let reading = null;\n    for (let i = 0; i < samples.length; i += 1) {\n      samplesRing[samplesWritten % fftSize] = samples[i];\n      samplesWritten += 1;\n      sinceHop += 1;\n      if (sinceHop === hop) {\n        sinceHop = 0;\n        const next = ingest(computeOnsetStrength());\n        if (next) {\n          reading = reading?.isNewlyStable ? { ...next, isNewlyStable: true } : next;\n        }\n      }\n    }\n    return reading;\n  }\n  function onsetCurve(samples) {\n    const curve = new Float32Array(Math.floor(samples.length / hop));\n    for (let i = 0; i < samples.length; i += 1) {\n      samplesRing[samplesWritten % fftSize] = samples[i];\n      samplesWritten += 1;\n      if (samplesWritten % hop === 0) {\n        curve[samplesWritten / hop - 1] = computeOnsetStrength();\n      }\n    }\n    return curve;\n  }\n  function reset() {\n    onset.reset();\n    samplesRing.fill(0);\n    ossRing.fill(0);\n    recent.fill(0);\n    accumulated.fill(0);\n    frameTempos.fill(0);\n    samplesWritten = 0;\n    sinceHop = 0;\n    frames = 0;\n    accumulatedWeight = 0;\n    tempogramFrames = 0;\n    stableTempo = 0;\n  }\n  return {\n    candidates: collectCandidates,\n    process,\n    ingest,\n    onsetCurve,\n    progress: () => Math.min(1, frames / warmupFrames),\n    reset\n  };\n}\n\n// src/core/peak-detection.ts\nfunction findPeaksAtThreshold({\n  audioSampleRate,\n  data,\n  threshold,\n  offset = 0\n}) {\n  if (threshold < 0 || threshold > 1) {\n    throw new Error(\n      "Invalid threshold: " + threshold + ". Threshold must be between 0 and 1."\n    );\n  }\n  if (audioSampleRate <= 0) {\n    throw new Error(\n      "Invalid sample rate: " + audioSampleRate + ". Sample rate must be positive."\n    );\n  }\n  const peaks = [];\n  const skipForwardIndexes = computeIndexesToSkip(\n    peakSkipDuration,\n    audioSampleRate\n  );\n  if (!(skipForwardIndexes >= 1)) {\n    throw new RangeError(\n      `Invalid sample rate: ${audioSampleRate}. The peaks engine needs at least ${peaksMinSampleRate} Hz, where the skip after a peak is a whole sample.`\n    );\n  }\n  const { length } = data;\n  for (let i = offset; i < length; i += 1) {\n    if (data[i] > threshold) {\n      peaks.push(i);\n      i += skipForwardIndexes - 1;\n    }\n  }\n  return {\n    peaks,\n    threshold\n  };\n}\n\n// src/core/peaks-engine.ts\nvar PeaksEngine = class {\n  constructor(options) {\n    /** Rungs under this are dropped: raised to each rung a lock is offered on */\n    this.minValidThreshold = minValidThreshold;\n    this.validPeaks = generateValidPeaksModel();\n    this.nextIndexPeaks = generateNextIndexPeaksModel();\n    /** Number of the next chunk, from 1 */\n    this.skipIndexes = 1;\n    /** Samples analysed since the engine started */\n    this.effectiveBufferTime = 0;\n    /** Set by a lost pulse: the next lock may come from the rung of the last one */\n    this.mayRelockAtFloor = false;\n    this.options = options;\n  }\n  reset() {\n    this.minValidThreshold = minValidThreshold;\n    this.validPeaks = generateValidPeaksModel();\n    this.nextIndexPeaks = generateNextIndexPeaksModel();\n    this.skipIndexes = 1;\n    this.effectiveBufferTime = 0;\n    this.mayRelockAtFloor = false;\n  }\n  onReadingLost() {\n    this.mayRelockAtFloor = true;\n  }\n  /** Seconds of audio heard before a lock is offered: cut to the restart period, or the restart would come first */\n  stableWarmUpSeconds() {\n    const { restartAfterSeconds } = this.options;\n    return restartAfterSeconds === void 0 ? stableWarmUpSeconds : Math.min(stableWarmUpSeconds, restartAfterSeconds);\n  }\n  /**\n   * Drops the rungs under `minThreshold`, to bound the work, and makes it the floor\n   * @param minThreshold A rung of the ladder\n   */\n  async clearValidPeaks(minThreshold) {\n    this.minValidThreshold = minThreshold;\n    await descendingOverThresholds(async (threshold) => {\n      if (threshold < minThreshold && this.validPeaks[threshold] !== void 0) {\n        delete this.validPeaks[threshold];\n        delete this.nextIndexPeaks[threshold];\n      }\n      return false;\n    });\n  }\n  /**\n   * Analyses one buffer of lowpassed samples\n   * @param channelData The buffer\n   * @param bufferSize Samples in it\n   * @param sampleRate Sample rate in Hz\n   * @returns What this step measured\n   */\n  async analyze(channelData, bufferSize, sampleRate2) {\n    this.effectiveBufferTime += bufferSize;\n    const currentMaxIndex = bufferSize * this.skipIndexes;\n    const debugPeaks = await this.findPeaks({ sampleRate: sampleRate2, channelData, currentMinIndex: currentMaxIndex - bufferSize, currentMaxIndex });\n    this.skipIndexes++;\n    const fraction = computeProgress(this.validPeaks);\n    const { bpm: candidates, threshold } = await computeBpm({ audioSampleRate: sampleRate2, data: this.validPeaks, tempoRange: this.options.tempoRange });\n    const heard = this.effectiveBufferTime / sampleRate2 >= this.stableWarmUpSeconds();\n    const fuller = threshold > this.minValidThreshold || this.mayRelockAtFloor && threshold === this.minValidThreshold;\n    const lockOffered = candidates.length > 0 && heard && fuller;\n    if (lockOffered) {\n      this.mayRelockAtFloor = false;\n      await this.clearValidPeaks(threshold);\n    }\n    const firstPeak = candidates.length > 0 ? this.validPeaks[threshold]?.[0] ?? 0 : 0;\n    return {\n      fresh: true,\n      candidates,\n      from: firstPeak / sampleRate2,\n      pulse: hasPulse(channelData, bufferSize),\n      lockOffered,\n      progress: fraction,\n      // The candidates carry the raw scores the benchmark records to re-fit the calibration\n      debug: this.options.debug ? { threshold, floor: this.minValidThreshold, newPeaks: debugPeaks, candidates } : void 0\n    };\n  }\n  /**\n   * Finds this chunk\'s peaks on every rung from the top down to the floor, after each rung\'s mute window\n   * @returns The peaks found, as sample indexes since the engine started, when debug is on\n   */\n  async findPeaks({ sampleRate: sampleRate2, channelData, currentMinIndex, currentMaxIndex }) {\n    const found = [];\n    await descendingOverThresholds(async (threshold) => {\n      if (this.nextIndexPeaks[threshold] >= currentMaxIndex) {\n        return false;\n      }\n      const offset = Math.max(0, this.nextIndexPeaks[threshold] - currentMinIndex);\n      const { peaks, threshold: atThreshold } = findPeaksAtThreshold({ audioSampleRate: sampleRate2, data: channelData, threshold, offset });\n      for (const relativeChunkPeak of peaks) {\n        const index = currentMinIndex + relativeChunkPeak;\n        this.nextIndexPeaks[atThreshold] = index + defaultMuteTimeInIndexes;\n        this.validPeaks[atThreshold].push(index);\n        if (this.options.debug) {\n          found.push({ threshold: atThreshold, index });\n        }\n      }\n      const kept = this.validPeaks[atThreshold];\n      if (kept.length > maxKeptPeaks) {\n        kept.splice(0, kept.length - maxKeptPeaks);\n      }\n      return false;\n    }, this.minValidThreshold);\n    return found;\n  }\n};\nfunction hasPulse(channelData, bufferSize) {\n  const end = Math.min(bufferSize, channelData.length);\n  for (let i = 0; i < end; i++) {\n    if (channelData[i] > minValidThreshold) {\n      return true;\n    }\n  }\n  return false;\n}\n\n// src/core/engine.ts\nvar refusedRealtimeLowpass = "the realtime analyzer takes none. Realtime peaks has a fixed lowpass inside analyzer.input; for another, connect getBiquadFilter(audioContext, {frequency, q}) to analyzer.node. Only analyzeFullBuffer and analyzeChannelData take engine.lowpass";\nvar optionKeys = Object.freeze({\n  realtime: Object.freeze(["engine", "tempoRange", "processorUrl", "liveInput", "debug"]),\n  offline: Object.freeze(["engine", "tempoRange"])\n});\nvar misplacedOptions = Object.freeze({\n  realtime: /* @__PURE__ */ new Map([\n    ["lowpass", refusedRealtimeLowpass],\n    ["restartAfterSeconds", "it is a setting of peaks, given as engine: {name: \'peaks\', restartAfterSeconds}"],\n    ["mode", "it is a setting of the tempogram, given as engine: {name: \'tempogram\', mode: \'measured\'}"]\n  ]),\n  offline: /* @__PURE__ */ new Map([\n    ["lowpass", "it is a setting of peaks, given as engine: {name: \'peaks\', lowpass}"],\n    ["processorUrl", "only createRealtimeBpmAnalyzer takes it"],\n    ["liveInput", "only createRealtimeBpmAnalyzer takes it"],\n    ["debug", "only createRealtimeBpmAnalyzer takes it, since whole-buffer analysis emits no events"]\n  ])\n});\nvar engineKeys = Object.freeze({\n  realtime: Object.freeze({\n    peaks: Object.freeze(["name", "restartAfterSeconds"]),\n    tempogram: Object.freeze(["name", "mode"])\n  }),\n  offline: Object.freeze({\n    peaks: Object.freeze(["name", "lowpass"])\n  })\n});\nvar refusedEngineKeys = Object.freeze({\n  realtime: /* @__PURE__ */ new Map([\n    ["lowpass", refusedRealtimeLowpass],\n    ["restartAfterSeconds", "only peaks takes it: the tempogram\'s memory of past tempos fades on its own, so it follows a tempo change"],\n    ["mode", "only the tempogram takes it"]\n  ]),\n  offline: /* @__PURE__ */ new Map([\n    ["restartAfterSeconds", "whole-buffer analysis has no stream to follow: it analyses the buffer in one call, so nothing restarts"],\n    ["mode", "only the realtime tempogram takes it"]\n  ])\n});\nfunction createEngine(engine, tempoRange, debug) {\n  if (engine.name === "peaks") {\n    const peaks = new PeaksEngine({ tempoRange, restartAfterSeconds: engine.restartAfterSeconds, debug });\n    return {\n      name: "peaks",\n      analyze: async (channelData, bufferSize, sampleRate2) => peaks.analyze(channelData, bufferSize, sampleRate2),\n      restart: () => {\n        peaks.reset();\n      },\n      onReadingLost: () => {\n        peaks.onReadingLost();\n      }\n    };\n  }\n  let detector;\n  return {\n    name: "tempogram",\n    async analyze(channelData, _bufferSize, sampleRate2) {\n      detector ?? (detector = createTempogramDetector({ sampleRate: sampleRate2, tempoRange, tuning: engine.tuning }));\n      const reading = detector.process(channelData);\n      const candidates = reading?.candidates ?? [];\n      return {\n        fresh: reading !== null,\n        candidates,\n        from: 0,\n        pulse: candidates.length > 0,\n        lockOffered: reading?.isStable ?? false,\n        progress: detector.progress(),\n        // frameTempo and leads let the benchmark replay the stable rule for other lock bands\n        debug: debug && reading ? { candidates, stable: reading.isStable, frameTempo: reading.frameTempo, leads: reading.leads } : void 0\n      };\n    },\n    restart: () => {\n      detector?.reset();\n    },\n    onReadingLost: () => void 0\n  };\n}\nfunction toReading(tempos, audio, engine, tempoRange, calibrated = true) {\n  const top = tempos[0];\n  if (top === void 0) {\n    return null;\n  }\n  const candidates = tempos.slice(0, 5).map((tempo, index) => Object.freeze({\n    bpm: tempo.tempo,\n    relation: index === 0 ? "top" : relationTo(top.tempo, tempo.tempo)\n  }));\n  return Object.freeze({\n    bpm: top.tempo,\n    bpmExact: top.exact,\n    // The engine\'s raw score, mapped to the chance this reading is right, or null when the reading\'s tempo or the\n    // analysis\'s range is outside the measured tempo range, or the calibration never saw such a reading\n    confidence: calibrated ? calibrate(engine, top.confidence, top.tempo, tempoRange) : null,\n    candidates: Object.freeze(candidates),\n    audio: Object.freeze({ from: audio.from, to: audio.to, contextTime: audio.contextTime }),\n    engine\n  });\n}\n\n// src/core/tracker.ts\nfunction createTracker(hysteresis) {\n  let status = "listening";\n  let anchor = 0;\n  let outsideSince = null;\n  let lastPulseAt = 0;\n  let pendingOffer = false;\n  let listeningReason = "started";\n  const enterListening = (reason) => {\n    status = "listening";\n    listeningReason = reason;\n    outsideSince = null;\n    pendingOffer = false;\n    return { status, reason };\n  };\n  const hold = () => ({ status });\n  function stepLocked(bpm, input) {\n    if (input.lockOffered) {\n      anchor = bpm;\n    }\n    if (Math.abs(bpm - anchor) <= hysteresis.unlockBand * anchor) {\n      outsideSince = null;\n      return hold();\n    }\n    outsideSince ?? (outsideSince = input.now);\n    if (input.now - outsideSince < hysteresis.unlockAfterSeconds) {\n      return hold();\n    }\n    status = "settling";\n    outsideSince = null;\n    return { status, reason: "unlocked" };\n  }\n  function step(input) {\n    if (input.pulse) {\n      lastPulseAt = input.now;\n    }\n    if (status === "listening") {\n      pendingOffer || (pendingOffer = input.lockOffered);\n      if (input.bpm === null || !input.pulse) {\n        return hold();\n      }\n      status = "settling";\n      return { status, reason: "first-reading" };\n    }\n    if (input.now - lastPulseAt >= hysteresis.pulseLostAfterSeconds) {\n      return enterListening("pulse-lost");\n    }\n    if (input.bpm === null) {\n      return hold();\n    }\n    if (status === "locked") {\n      return stepLocked(input.bpm, input);\n    }\n    const offered = input.lockOffered || pendingOffer;\n    pendingOffer = false;\n    if (!offered) {\n      return hold();\n    }\n    if (!input.acceptLock()) {\n      return hold();\n    }\n    status = "locked";\n    anchor = input.bpm;\n    outsideSince = null;\n    return { status, reason: "locked" };\n  }\n  return {\n    step,\n    restart(reason) {\n      lastPulseAt = 0;\n      pendingOffer = false;\n      if (status !== "listening") {\n        return enterListening(reason);\n      }\n      return reason === "audio-lost" && listeningReason !== "audio-lost" ? enterListening(reason) : hold();\n    },\n    reset() {\n      status = "listening";\n      listeningReason = "reset";\n      anchor = 0;\n      outsideSince = null;\n      lastPulseAt = 0;\n      pendingOffer = false;\n    },\n    status: () => status\n  };\n}\n\n// src/core/session.ts\nfunction createSession(options, clock = () => null) {\n  const engine = createEngine(options.engine, options.tempoRange, options.debug);\n  const tracker = createTracker(options.hysteresis ?? HYSTERESIS);\n  const { restartAfterSeconds } = options.engine;\n  let epoch = 0;\n  let seconds = 0;\n  let engineStart = 0;\n  const listening = (progress, reason) => ({\n    type: "step",\n    protocol: PROTOCOL,\n    epoch,\n    status: "listening",\n    progress,\n    reason\n  });\n  function restart(reason) {\n    engine.restart();\n    clock()?.forget();\n    engineStart = seconds;\n    const moved = tracker.restart(reason);\n    return moved.reason === void 0 ? [] : [listening(0, moved.reason)];\n  }\n  async function analyze(channelData, bufferSize, sampleRate2, contextTime = null) {\n    const messages = [];\n    if (restartAfterSeconds !== void 0 && seconds - engineStart >= restartAfterSeconds) {\n      messages.push(...restart("tempo-changed"));\n    }\n    const measuredIn = epoch;\n    const step = await engine.analyze(channelData, bufferSize, sampleRate2);\n    if (measuredIn !== epoch) {\n      return [];\n    }\n    seconds += bufferSize / sampleRate2;\n    if (step.debug !== void 0) {\n      messages.push({ type: "debug", protocol: PROTOCOL, epoch, engine: engine.name, data: step.debug });\n    }\n    const progress = Math.min(1, Math.max(0, step.progress));\n    if (!step.fresh) {\n      return tracker.status() === "listening" ? [...messages, listening(progress)] : messages;\n    }\n    const lossClock = clock();\n    const top = step.candidates[0];\n    const moved = tracker.step({\n      now: seconds,\n      bpm: top?.tempo ?? null,\n      pulse: step.pulse,\n      lockOffered: step.lockOffered,\n      acceptLock: () => lossClock?.offerLock() ?? true\n    });\n    if (moved.reason === "pulse-lost" || moved.reason === "unlocked") {\n      engine.onReadingLost();\n    }\n    if (moved.status === "listening") {\n      return [...messages, listening(progress, moved.reason)];\n    }\n    const reading = toReading(step.candidates, { from: Math.min(seconds, engineStart + step.from), to: seconds, contextTime }, engine.name, options.tempoRange);\n    if (reading === null) {\n      return messages;\n    }\n    return [...messages, { type: "step", protocol: PROTOCOL, epoch, status: moved.status, reading, reason: moved.reason }];\n  }\n  return {\n    analyze,\n    adopt(next) {\n      epoch = next;\n      seconds = 0;\n      engineStart = 0;\n      engine.restart();\n      clock()?.forget();\n      tracker.reset();\n      return [{ type: "ready", protocol: PROTOCOL, epoch }];\n    },\n    restartForLostAudio: () => restart("audio-lost"),\n    epoch: () => epoch\n  };\n}\n\n// src/processor/realtime-bpm-processor.ts\nvar renderQuantumFrames = 128;\nvar errorMessage = (error) => error instanceof Error ? error.message : String(error);\nvar RealTimeBpmProcessor = class extends AudioWorkletProcessor {\n  constructor(options) {\n    super(options);\n    this.session = null;\n    this.stopped = false;\n    // Guards against re-entrant analysis calls. process() is invoked every render quantum; without this flag, a\n    // slow analysis could have several concurrent invocations mutating the session\'s shared state.\n    this.analysisInProgress = false;\n    // Made by the first report of a live input\'s clock: a source the audio thread pulls waits for it and loses nothing.\n    this.sampleClock = null;\n    // Only an analyzer made with `liveInput` reports a clock: from any other, `delivered` is ignored\n    this.liveInput = false;\n    this.silentQuantum = new Float32Array(renderQuantumFrames);\n    // Hears kicks in every quantum of real input, apart from the analysis: the kick event\n    this.kickDetector = createKickDetector(sampleRate);\n    // Set while the input has no channels (a source that ended or was disconnected): the kicks start over after it\n    this.inputGap = false;\n    // Made once, as the detector calls it from inside the render loop\n    this.onKick = (contextTime, strength) => {\n      this.post({ type: "kick", protocol: PROTOCOL, epoch: this.session.epoch(), contextTime: Math.max(0, contextTime), strength });\n    };\n    this.aggregate = chunkAggregator();\n    this.port.addEventListener("message", this.onMessage.bind(this));\n    this.port.start();\n    const processorOptions = options.processorOptions;\n    if (compatibleProtocol(processorOptions?.protocol) === null) {\n      this.fail("ProtocolError", `the analyzer speaks protocol ${describeProtocol(processorOptions?.protocol)}, this processor ${ownProtocol}: a stale processor file?`);\n      return;\n    }\n    this.liveInput = processorOptions.liveInput === true;\n    this.session = createSession(processorOptions, () => this.sampleClock);\n    this.post({ type: "ready", protocol: PROTOCOL, epoch: 0 });\n  }\n  /** Every message leaves stamped with when it was sent, for the main thread\'s epoch watchdog */\n  post(message) {\n    this.port.postMessage({ ...message, at: currentTime });\n  }\n  /**\n   * Ends the processor with a fatal fault: the main thread stops, whatever epoch it is in\n   * @param name The error\'s name\n   * @param message What went wrong\n   */\n  fail(name, message) {\n    if (this.stopped) {\n      return;\n    }\n    this.stopped = true;\n    this.post({ type: "fault", protocol: PROTOCOL, epoch: this.session?.epoch() ?? 0, fatal: true, error: { name, message } });\n  }\n  /**\n   * Handle message event\n   * @param event Contain event data from main process\n   */\n  onMessage(event) {\n    const data = event?.data;\n    if (typeof data !== "object" || data === null || !("type" in data) || this.stopped || this.session === null) {\n      return;\n    }\n    try {\n      this.handle(data);\n    } catch (error) {\n      this.fail("ProcessorError", errorMessage(error));\n    }\n  }\n  handle(data) {\n    const protocol = compatibleProtocol(data.protocol);\n    if (protocol === null) {\n      this.fail("ProtocolError", `host message of protocol ${describeProtocol(data.protocol)}, this processor speaks ${ownProtocol}`);\n      return;\n    }\n    const known = data.type === "reset" || data.type === "stop" || data.type === "delivered";\n    if (!known) {\n      if (!mayAddTypes(protocol)) {\n        this.fail("ProtocolError", `unknown host message type ${JSON.stringify(data.type)} from protocol ${describeProtocol(protocol)}`);\n      }\n      return;\n    }\n    if (data.type === "stop") {\n      this.stopped = true;\n      return;\n    }\n    if (data.type === "reset") {\n      const { epoch } = data;\n      if (typeof epoch !== "number" || !Number.isSafeInteger(epoch) || epoch <= this.session.epoch()) {\n        this.fail("ProtocolError", `reset to epoch ${String(epoch)}, which is not after ${this.session.epoch()}`);\n        return;\n      }\n      this.session.adopt(epoch).forEach((message) => {\n        this.post(message);\n      });\n      this.kickDetector.reset();\n      return;\n    }\n    if (!this.liveInput) {\n      return;\n    }\n    const { seconds } = data;\n    if (typeof seconds !== "number" || !Number.isFinite(seconds)) {\n      this.fail("ProtocolError", `delivered ${String(seconds)} seconds, which is not a finite number`);\n      return;\n    }\n    this.sampleClock ?? (this.sampleClock = createSampleClock(sampleRate));\n    this.sampleClock.observe(seconds);\n  }\n  /**\n   * Process function to handle chunks of data\n   * @param inputs Inputs (the data we need to process)\n   * @param _outputs Outputs (not useful for now)\n   * @param _parameters Parameters\n   * @returns False once stopped, so the browser may drop the processor\n   */\n  process(inputs, _outputs, _parameters) {\n    if (this.stopped || this.session === null) {\n      return false;\n    }\n    try {\n      this.render(inputs[0]?.[0]);\n    } catch (error) {\n      this.fail("ProcessorError", errorMessage(error));\n    }\n    return !this.stopped;\n  }\n  render(currentChunk) {\n    const owesSilence = this.sampleClock?.advance(renderQuantumFrames) ?? false;\n    if (this.sampleClock?.takeStartOver()) {\n      this.session.restartForLostAudio().forEach((message) => {\n        this.post(message);\n      });\n      this.kickDetector.reset();\n    }\n    if (!currentChunk) {\n      this.inputGap = true;\n      return;\n    }\n    if (this.inputGap) {\n      this.inputGap = false;\n      this.kickDetector.reset();\n    }\n    this.kickDetector.process(currentChunk, currentTime, this.onKick);\n    if (owesSilence) {\n      this.analyze(this.silentQuantum, true);\n    }\n    this.analyze(currentChunk);\n  }\n  /**\n   * Aggregates a quantum, and analyzes the buffer when it is full\n   * @param currentChunk The quantum\n   * @param anotherFollows Whether another quantum is aggregated at once, over the buffer an analysis may still be reading\n   */\n  analyze(currentChunk, anotherFollows = false) {\n    const { isBufferFull, buffer, bufferSize } = this.aggregate(currentChunk);\n    if (!isBufferFull || this.analysisInProgress || this.session === null) {\n      return;\n    }\n    this.analysisInProgress = true;\n    const session = this.session;\n    const measuredIn = session.epoch();\n    const contextTime = currentTime + (anotherFollows ? 0 : renderQuantumFrames / sampleRate);\n    session.analyze(anotherFollows ? buffer.slice() : buffer, bufferSize, sampleRate, contextTime).then((messages) => {\n      if (!this.stopped) {\n        messages.forEach((message) => {\n          this.post(message);\n        });\n      }\n    }, (error) => {\n      this.post({ type: "fault", protocol: PROTOCOL, epoch: measuredIn, fatal: false, error: { name: "AnalysisError", message: errorMessage(error) } });\n    }).finally(() => {\n      this.analysisInProgress = false;\n    });\n  }\n};\nregisterProcessor(realtimeBpmProcessorName, RealTimeBpmProcessor);\nvar realtime_bpm_processor_default = {};\nexport {\n  RealTimeBpmProcessor,\n  realtime_bpm_processor_default as default\n};\n//# sourceMappingURL=realtime-bpm-processor.js.map\n';
var generated_processor_default = realtimeBpmProcessor;

// src/contract/types.ts
var PROTOCOL = Object.freeze({ major: 1, minor: 0 });
var RELATION_TOLERANCE = 0.02;
var HYSTERESIS = Object.freeze({
  lockBand: 0.02,
  lockAfterSeconds: 8,
  unlockBand: 0.04,
  unlockAfterSeconds: 2,
  pulseLostAfterSeconds: 2
});

// src/contract/protocol.ts
var isCount = (value) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
function compatibleProtocol(value, own = PROTOCOL) {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const { major, minor } = value;
  return isCount(major) && isCount(minor) && major === own.major ? { major, minor } : null;
}
var mayAddTypes = (peer, own = PROTOCOL) => peer.minor > own.minor;
function describeProtocol(value) {
  const known = typeof value === "object" && value !== null ? value : null;
  return known !== null && isCount(known.major) && isCount(known.minor) ? `${known.major}.${known.minor}` : JSON.stringify(value) ?? "none";
}
var ownProtocol = `${PROTOCOL.major}.${PROTOCOL.minor}`;

// src/contract/transitions.ts
var active = ["listening", "settling", "locked"];
var TRANSITIONS = [
  { from: "listening", to: "settling", reason: "first-reading", source: "engine" },
  { from: "settling", to: "locked", reason: "locked", source: "engine" },
  { from: "locked", to: "settling", reason: "unlocked", source: "engine" },
  ...["pulse-lost", "audio-lost", "tempo-changed"].flatMap((reason) => [
    { from: "settling", to: "listening", reason, source: "engine" },
    { from: "locked", to: "listening", reason, source: "engine" }
  ]),
  { from: "listening", to: "listening", reason: "audio-lost", source: "engine" },
  ...active.map((from) => ({ from, to: "listening", reason: "reset", source: "caller" })),
  ...active.map((from) => ({ from, to: "stopped", reason: "stopped", source: "caller" })),
  ...active.map((from) => ({ from, to: "stopped", reason: "failed", source: "fault" }))
];
function isLegal(from, to, reason, source) {
  return TRANSITIONS.some((rule) => rule.from === from && rule.to === to && rule.reason === reason && rule.source === source);
}
function initialState() {
  return { status: "listening", epoch: 0, progress: 0, reason: "started" };
}
var resetAfterStop = { name: "InvalidStateError", message: "reset() after stop()" };
var unchanged = (state) => ({ state, events: [], post: [], refused: null });
function transition(from, to, reason) {
  return { type: "statechange", detail: { from, to, reason } };
}
function fail(state, error) {
  const to = { status: "stopped", epoch: state.epoch, error };
  return { state: to, events: [transition(state, to, "failed")], post: [{ type: "stop", protocol: PROTOCOL }], refused: null };
}
var protocolError = (state, message) => fail(state, freeze({ name: "ProtocolError", message }));
function assertNever(value) {
  throw new TypeError(`unhandled reducer input ${JSON.stringify(value)}`);
}
function reduce(state, input) {
  if (state.status === "stopped") {
    return input.kind === "reset" ? { ...unchanged(state), refused: resetAfterStop } : unchanged(state);
  }
  switch (input.kind) {
    case "reset": {
      const to = { status: "listening", epoch: state.epoch + 1, progress: 0, reason: "reset" };
      return {
        state: to,
        events: [transition(state, to, "reset"), { type: "progress", detail: { fraction: 0 } }],
        post: [{ type: "reset", protocol: PROTOCOL, epoch: to.epoch }],
        refused: null
      };
    }
    case "stop": {
      const to = { status: "stopped", epoch: state.epoch, error: null };
      return { state: to, events: [transition(state, to, "stopped")], post: [{ type: "stop", protocol: PROTOCOL }], refused: null };
    }
    case "fault":
      return fail(state, input.error);
    case "message":
      return reduceMessage(state, input.data);
    default:
      return assertNever(input);
  }
}
function reduceMessage(state, data) {
  const protocol = isRecord(data) ? compatibleProtocol(data.protocol) : null;
  if (!isRecord(data) || protocol === null) {
    const theirs = describeProtocol(isRecord(data) ? data.protocol : void 0);
    return protocolError(state, `processor protocol ${theirs} is not ${PROTOCOL.major}.x: a stale processor file?`);
  }
  if (data.type === "fault" && data.fatal === true) {
    return fail(state, readError(data.error) ?? freeze({ name: "ProcessorError", message: "fatal fault" }));
  }
  const { epoch } = data;
  if (typeof epoch !== "number" || !Number.isSafeInteger(epoch) || epoch < 0 || epoch > state.epoch) {
    return protocolError(state, `epoch ${JSON.stringify(epoch)} is not a count up to ${state.epoch}`);
  }
  if (epoch < state.epoch) {
    return unchanged(state);
  }
  switch (data.type) {
    case "ready":
      return unchanged(state);
    case "debug":
      return data.engine === "peaks" || data.engine === "tempogram" ? { ...unchanged(state), events: [{ type: "debug", detail: { engine: data.engine, data: data.data } }] } : protocolError(state, "debug without an engine");
    case "fault": {
      const error = readError(data.error);
      return data.fatal === false && error !== null ? { ...unchanged(state), events: [{ type: "error", detail: error }] } : protocolError(state, "fault without fatal or a known error");
    }
    case "step":
      return reduceStep(state, data);
    case "kick":
      return isTime(data.contextTime) && isFraction(data.strength) ? { ...unchanged(state), events: [{ type: "kick", detail: freeze({ contextTime: data.contextTime, strength: data.strength }) }] } : protocolError(state, "kick without a context time and a strength from 0 to 1");
    default:
      return mayAddTypes(protocol) ? unchanged(state) : protocolError(state, `unknown message type ${JSON.stringify(data.type)} from protocol ${describeProtocol(protocol)}`);
  }
}
var engineReasons = ["first-reading", "locked", "unlocked", "pulse-lost", "audio-lost", "tempo-changed"];
function reduceStep(state, data) {
  const { status, reason } = data;
  if (reason !== void 0 && !engineReasons.includes(reason)) {
    return protocolError(state, `unknown reason ${JSON.stringify(reason)}`);
  }
  if (status !== "listening" && status !== "settling" && status !== "locked") {
    return protocolError(state, `unknown status ${JSON.stringify(status)}`);
  }
  const engineReason = reason;
  const moved = status !== state.status || engineReason !== void 0;
  const repeated = state.status === "listening" && status === "listening" && engineReason === state.reason;
  if (moved && (engineReason === void 0 || repeated || !isLegal(state.status, status, engineReason, "engine"))) {
    return protocolError(state, `${state.status} to ${status} for ${engineReason ?? "no reason"}`);
  }
  if (status === "listening") {
    if (!isFraction(data.progress)) {
      return protocolError(state, "listening step without a progress from 0 to 1");
    }
    const entered = engineReason === "pulse-lost" || engineReason === "audio-lost" || engineReason === "tempo-changed";
    const listeningReason = entered ? engineReason : state.status === "listening" ? state.reason : "started";
    const to2 = { status, epoch: state.epoch, progress: data.progress, reason: listeningReason };
    const measurement2 = { type: "progress", detail: { fraction: data.progress } };
    return { state: to2, events: engineReason === void 0 ? [measurement2] : [transition(state, to2, engineReason), measurement2], post: [], refused: null };
  }
  const reading = readReading(data.reading);
  if (reading === null) {
    return protocolError(state, "step without a valid reading");
  }
  if (state.status !== "listening" && reading.audio.to < state.reading.audio.to) {
    return protocolError(state, "reading audio went back in time within one epoch");
  }
  const to = { status, epoch: state.epoch, reading };
  const measurement = { type: "reading", detail: reading };
  return { state: to, events: engineReason === void 0 ? [measurement] : [transition(state, to, engineReason), measurement], post: [], refused: null };
}
var isRecord = (value) => typeof value === "object" && value !== null;
var isPositive = (value) => typeof value === "number" && Number.isFinite(value) && value > 0;
var isFraction = (value) => typeof value === "number" && value >= 0 && value <= 1;
var isConfidence = (value) => value === null || isFraction(value);
var isTime = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0;
var errorNames = ["ProtocolError", "ProcessorError", "AnalysisError"];
var freeze = (value) => Object.freeze(value);
function readError(value) {
  return isRecord(value) && errorNames.includes(value.name) && typeof value.message === "string" ? freeze({ name: value.name, message: value.message }) : null;
}
function readCandidate(value, index, top) {
  if (!isRecord(value) || !isPositive(value.bpm)) {
    return null;
  }
  const expected = index === 0 ? "top" : relationTo(top, value.bpm);
  return value.relation === expected && (index > 0 || value.bpm === top) ? freeze({ bpm: value.bpm, relation: expected }) : null;
}
var EXACT_TEMPO_SPAN = 1.5;
function readReading(value) {
  if (!isRecord(value) || !isPositive(value.bpm) || !isConfidence(value.confidence)) {
    return null;
  }
  const { bpm, bpmExact, confidence, candidates, audio, engine } = value;
  if (!isPositive(bpmExact) || Math.abs(bpmExact - bpm) > EXACT_TEMPO_SPAN) {
    return null;
  }
  if (!Array.isArray(candidates) || candidates.length === 0 || candidates.length > 5) {
    return null;
  }
  const read2 = candidates.map((candidate, index) => readCandidate(candidate, index, bpm));
  const audioOk = isRecord(audio) && typeof audio.from === "number" && typeof audio.to === "number" && audio.from >= 0 && audio.from <= audio.to && Number.isFinite(audio.to) && (audio.contextTime === null || typeof audio.contextTime === "number" && Number.isFinite(audio.contextTime) && audio.contextTime >= 0);
  if (read2.includes(null) || !audioOk || engine !== "peaks" && engine !== "tempogram") {
    return null;
  }
  return freeze({
    bpm,
    bpmExact,
    confidence,
    candidates: freeze(read2),
    audio: freeze({ from: audio.from, to: audio.to, contextTime: audio.contextTime }),
    engine
  });
}
function relationTo(top, bpm) {
  const near = (target) => Math.abs(bpm - target) <= target * RELATION_TOLERANCE;
  if (near(top / 2)) {
    return "half";
  }
  return near(top * 2) ? "double" : "other";
}
var MAX_QUEUED_COMMANDS = 16;
function createDispatcher(emit, post, initial = initialState()) {
  let state = initial;
  let dispatching = false;
  const queue = [];
  const run = (input) => {
    const result = reduce(state, input);
    state = result.state;
    result.post.forEach(post);
    result.events.forEach(emit);
    return result.refused;
  };
  const apply = (input) => {
    if (dispatching) {
      if (input.kind === "reset" && (state.status === "stopped" || queue.some(({ kind }) => kind === "stop" || kind === "fault"))) {
        return resetAfterStop;
      }
      if (queue.length >= MAX_QUEUED_COMMANDS) {
        throw new RangeError(`more than ${MAX_QUEUED_COMMANDS} commands queued from listeners in one dispatch`);
      }
      queue.push(input);
      return null;
    }
    dispatching = true;
    try {
      const refused = run(input);
      for (let index = 0; index < MAX_QUEUED_COMMANDS && queue.length > 0; index += 1) {
        run(queue.shift());
      }
      if (queue.length > 0) {
        throw new RangeError(`listeners kept queueing commands past ${MAX_QUEUED_COMMANDS} in one dispatch`);
      }
      return refused;
    } finally {
      queue.length = 0;
      dispatching = false;
    }
  };
  return { state: () => state, apply };
}

// src/core/context-now.ts
function contextNow(context, heard = null, now = performance.now()) {
  const { currentTime } = context;
  if (context.state !== "running") {
    return currentTime;
  }
  const sinceHeard = heard === null ? -Infinity : heard.at + (now - heard.wall) / 1e3;
  return Math.max(currentTime, outputClock(context, now), sinceHeard);
}
function outputClock(context, now) {
  const output = context;
  if (typeof output.getOutputTimestamp !== "function") {
    return -Infinity;
  }
  const { contextTime, performanceTime } = output.getOutputTimestamp.call(context);
  if (typeof contextTime !== "number" || typeof performanceTime !== "number" || performanceTime <= 0) {
    return -Infinity;
  }
  const latency = typeof output.outputLatency === "number" ? output.outputLatency : 0;
  return contextTime + latency + (now - performanceTime) / 1e3;
}

// src/core/sample-clock.ts
var reportEveryMs = 250;
function followTrackClock(track, report) {
  if (!("stats" in track)) {
    return () => void 0;
  }
  const timer = setInterval(() => {
    if (track.readyState === "ended") {
      clearInterval(timer);
      return;
    }
    const duration = track.stats?.totalFramesDuration;
    if (typeof duration === "number" && Number.isFinite(duration)) {
      report(duration / 1e3);
    }
  }, reportEveryMs);
  return () => {
    clearInterval(timer);
  };
}

// src/core/bpm-analyzer.ts
var readyTimeoutMs = 5e3;
var staleAfterSeconds = 1;
var readiness = /* @__PURE__ */ new WeakMap();
var processorProtocols = /* @__PURE__ */ new WeakMap();
var faults = /* @__PURE__ */ new WeakMap();
var constructionKey = /* @__PURE__ */ Symbol("BpmAnalyzer construction");
function failAnalyzer(analyzer, error) {
  faults.get(analyzer)?.(error);
}
function constructAnalyzer(workletNode, createInput, liveInput) {
  return construct(workletNode, createInput, liveInput);
}
var construct;
async function whenReady(analyzer, timeoutMs = readyTimeoutMs) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      failAnalyzer(analyzer, { name: "ProtocolError", message: `the processor sent no ready within ${timeoutMs} ms: a stale processor file?` });
      reject(new Error("unreachable"));
    }, timeoutMs);
  });
  try {
    await Promise.race([readiness.get(analyzer), timeout]);
  } catch {
    const { state } = analyzer;
    const error = state.status === "stopped" ? state.error : null;
    const failure = new Error(`realtime-bpm-analyzer processor failed to start: ${error?.message ?? "unknown error"}`);
    failure.name = error?.name ?? "ProcessorError";
    throw failure;
  } finally {
    clearTimeout(timer);
  }
}
var _BpmAnalyzer = class _BpmAnalyzer extends EventTarget {
  /**
   * Private: build an analyzer with `createRealtimeBpmAnalyzer`
   * @hidden
   */
  constructor(key, workletNode, createInput = () => workletNode, liveInput) {
    if (key !== constructionKey) {
      throw new TypeError("BpmAnalyzer cannot be built with new: call createRealtimeBpmAnalyzer()");
    }
    super();
    this.listeners = /* @__PURE__ */ new Map();
    // Per wrapper, how to drop its `signal`'s abort listener, so an unsubscribed listener leaves nothing on the signal
    this.abortDetach = /* @__PURE__ */ new WeakMap();
    // The context time of the last reset(), while messages of older epochs are still expected
    this.resetAt = null;
    // The last processor message's send time, for a clock that runs on where currentTime freezes (see contextNow)
    this.heard = null;
    this.markReady = () => void 0;
    this.markFailed = () => void 0;
    this.node = workletNode;
    this.createInput = createInput;
    readiness.set(this, new Promise((resolve, reject) => {
      this.markReady = resolve;
      this.markFailed = reject;
    }));
    readiness.get(this)?.catch(() => void 0);
    faults.set(this, (error) => {
      this.dispatcher.apply({ kind: "fault", error: Object.freeze({ ...error }) });
      this.settle();
    });
    this.dispatcher = createDispatcher((event) => {
      this.emit(event);
    }, (message) => {
      this.node.port.postMessage(message);
    });
    this.stopFollowing = liveInput ? followTrackClock(liveInput, (seconds) => {
      if (this.state.status !== "stopped") {
        this.node.port.postMessage({ type: "delivered", protocol: PROTOCOL, seconds });
      }
    }) : () => void 0;
    this.node.port.onmessage = (event) => {
      this.receive(event.data);
    };
    this.node.port.onmessageerror = () => {
      failAnalyzer(this, { name: "ProcessorError", message: "a processor message could not be deserialised" });
    };
    this.node.onprocessorerror = () => {
      failAnalyzer(this, { name: "ProcessorError", message: "the processor threw (processorerror)" });
    };
  }
  /**
   * Where to connect the audio source: `source.connect(analyzer.input)`
   * @remarks
   * Holds what the engine needs in front of it, the lowpass for `peaks` and nothing for `tempogram`, so changing
   * engine never changes the graph. Built on first use.
   */
  get input() {
    this.inputNode ?? (this.inputNode = this.createInput());
    return this.inputNode;
  }
  /** The current snapshot: see `AnalyzerState` for its guarantees */
  get state() {
    return this.dispatcher.state();
  }
  /**
   * Starts over: `listening` with the next epoch, then `statechange` (reason `reset`) and `progress` 0.
   * Nothing measured before the call is reported after it.
   * @throws {DOMException} `InvalidStateError` once stopped
   */
  reset() {
    this.resetAt = contextNow(this.node.context, this.heard);
    const refused = this.dispatcher.apply({ kind: "reset" });
    this.settle();
    if (refused !== null) {
      throw new DOMException(refused.message, refused.name);
    }
  }
  /** Final: moves to `stopped` and stops the processor. A second call does nothing. */
  stop() {
    this.dispatcher.apply({ kind: "stop" });
    this.settle();
  }
  /**
   * Adds a listener for an event's payload
   * @param type - The event
   * @param listener - Called with the payload
   * @param options - `once`, and a `signal` that removes the listener when it aborts
   * @returns The function that removes the listener
   */
  on(type, listener, options) {
    const byType = this.listeners.get(type) ?? /* @__PURE__ */ new Map();
    this.listeners.set(type, byType);
    const existing = byType.get(listener);
    if (existing !== void 0) {
      return () => {
        this.removeIfCurrent(type, listener, existing);
      };
    }
    if (options?.signal?.aborted) {
      return () => void 0;
    }
    const wrapper = (event) => {
      if (options?.once) {
        this.removeIfCurrent(type, listener, wrapper);
      }
      listener(event.detail);
    };
    byType.set(listener, wrapper);
    this.addEventListener(type, wrapper);
    const signal = options?.signal;
    if (signal !== void 0) {
      const onAbort = () => {
        this.removeIfCurrent(type, listener, wrapper);
      };
      signal.addEventListener("abort", onAbort, { once: true });
      this.abortDetach.set(wrapper, () => {
        signal.removeEventListener("abort", onAbort);
      });
    }
    return () => {
      this.removeIfCurrent(type, listener, wrapper);
    };
  }
  /**
   * Removes a listener added with `on()`. Unknown listeners are ignored.
   * @param type - The event
   * @param listener - The listener given to `on()`
   */
  off(type, listener) {
    const wrapper = this.listeners.get(type)?.get(listener);
    if (wrapper !== void 0) {
      this.removeIfCurrent(type, listener, wrapper);
    }
  }
  connect(destination, outputIndex = 0, inputIndex = 0) {
    if (destination instanceof AudioNode) {
      return this.node.connect(destination, outputIndex, inputIndex);
    }
    this.node.connect(destination, outputIndex);
  }
  disconnect(destination, output, input) {
    if (destination === void 0) {
      this.node.disconnect();
    } else if (typeof destination === "number") {
      this.node.disconnect(destination);
    } else if (destination instanceof AudioNode) {
      if (output !== void 0 && input !== void 0) {
        this.node.disconnect(destination, output, input);
      } else if (output === void 0) {
        this.node.disconnect(destination);
      } else {
        this.node.disconnect(destination, output);
      }
    } else if (destination instanceof AudioParam) {
      if (output === void 0) {
        this.node.disconnect(destination);
      } else {
        this.node.disconnect(destination, output);
      }
    }
  }
  /** Removes a listener only if `on()` still holds this wrapper for it, so a stale unsubscribe is harmless */
  removeIfCurrent(type, listener, wrapper) {
    const byType = this.listeners.get(type);
    if (byType?.get(listener) !== wrapper) {
      return;
    }
    byType.delete(listener);
    this.removeEventListener(type, wrapper);
    this.abortDetach.get(wrapper)?.();
    this.abortDetach.delete(wrapper);
  }
  emit(event) {
    this.dispatchEvent(new CustomEvent(event.type, { detail: event.detail }));
  }
  /** Every port message goes through the reducer; `ready` and the epoch watchdog are read on the way */
  receive(data) {
    if (this.state.status === "stopped") {
      return;
    }
    const message = typeof data === "object" && data !== null ? data : null;
    const protocol = message?.type === "ready" && message.epoch === 0 ? compatibleProtocol(message.protocol) : null;
    if (protocol !== null) {
      processorProtocols.set(this, protocol);
      this.markReady();
    }
    if (typeof message?.at === "number" && Number.isFinite(message.at)) {
      this.heard = { at: message.at, wall: performance.now() };
    }
    const epoch = this.state.epoch;
    if (message?.epoch === epoch) {
      this.resetAt = null;
    }
    const stale = typeof message?.epoch === "number" && message.epoch < epoch && message.type !== "fault";
    if (stale && message !== null && this.resetAt !== null) {
      const { at } = message;
      if (typeof at !== "number" || !Number.isFinite(at)) {
        failAnalyzer(this, { name: "ProtocolError", message: "a processor message without its send time: a stale processor file?" });
        return;
      }
      if (at - this.resetAt > staleAfterSeconds) {
        failAnalyzer(this, { name: "ProtocolError", message: `the processor kept sending epoch ${String(message.epoch)} after reset() moved to ${epoch}` });
        return;
      }
    }
    this.dispatcher.apply({ kind: "message", data });
    this.settle();
  }
  /** Once stopped, for any reason: the track clock stops, and a factory still waiting is told */
  settle() {
    if (this.state.status === "stopped") {
      this.stopFollowing();
      this.markFailed();
    }
  }
  /**
   * Get the audio context associated with this analyzer
   */
  get context() {
    return this.node.context;
  }
  /**
   * Get the number of inputs
   */
  get numberOfInputs() {
    return this.node.numberOfInputs;
  }
  /**
   * Get the number of outputs
   */
  get numberOfOutputs() {
    return this.node.numberOfOutputs;
  }
  /**
   * Get the channel count
   */
  get channelCount() {
    return this.node.channelCount;
  }
  set channelCount(value) {
    this.node.channelCount = value;
  }
  /**
   * Get the channel count mode
   */
  get channelCountMode() {
    return this.node.channelCountMode;
  }
  set channelCountMode(value) {
    this.node.channelCountMode = value;
  }
  /**
   * Get the channel interpretation
   */
  get channelInterpretation() {
    return this.node.channelInterpretation;
  }
  set channelInterpretation(value) {
    this.node.channelInterpretation = value;
  }
};
construct = (workletNode, createInput, liveInput) => new _BpmAnalyzer(constructionKey, workletNode, createInput, liveInput);
var BpmAnalyzer = _BpmAnalyzer;

// src/core/lowpass.ts
var settingNames = /* @__PURE__ */ new Set(["frequency", "q"]);
var refusedSettings = /* @__PURE__ */ new Map([
  ["frequencyValue", "was removed in v6: use frequency"],
  ["qualityValue", "was removed in v6: use q"],
  ["Q", "is the DOM's spelling: use q"],
  ["detune", "is the DOM's, and has no equivalent here: fold it into frequency (frequency \xD7 2^(detune/1200))"],
  ["type", "is the DOM's: this filter is always a lowpass, so drop it"],
  ["gain", "is the DOM's: a lowpass has no gain, so drop it"]
]);
var unknownSetting = "is unknown: the settings are frequency and q";
var qMin = -758;
var qMax = 770;
function kindOf(value) {
  if (value === null) {
    return "null";
  }
  if (Array.isArray(value)) {
    return "an array";
  }
  const type = typeof value;
  return `${/^[aeiou]/.test(type) ? "an" : "a"} ${type}`;
}
function settingsObject(options) {
  if (options === void 0 || options === null) {
    return {};
  }
  if (typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError(`The lowpass settings are an object with frequency and q, not ${kindOf(options)}.`);
  }
  return options;
}
function finiteSetting(name, value, fallback) {
  if (value === void 0) {
    return fallback;
  }
  if (typeof value !== "number") {
    throw new TypeError(`The lowpass setting ${name} is ${kindOf(value)}: it must be a finite number.`);
  }
  if (!Number.isFinite(value)) {
    throw new RangeError(`The lowpass setting ${name} ${value} is not a finite number.`);
  }
  return value;
}
function resolveLowpass(options, sampleRate) {
  const settings = settingsObject(options);
  const refused = Object.keys(settings).find((key) => !settingNames.has(key));
  if (refused !== void 0) {
    throw new TypeError(`The lowpass setting ${refused} ${refusedSettings.get(refused) ?? unknownSetting}.`);
  }
  const frequency = finiteSetting("frequency", settings.frequency, lowpassFrequency);
  const q = finiteSetting("q", settings.q, lowpassQ);
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError(`Invalid sample rate: ${sampleRate}. Sample rate must be positive.`);
  }
  const nyquist = sampleRate / 2;
  const stored = Math.fround(frequency);
  if (!(stored > 0 && stored < nyquist)) {
    const asStored = frequency > 0 && frequency < nyquist ? ` (${stored} as the 32-bit float Web Audio stores)` : "";
    throw new RangeError(`The lowpass setting frequency ${frequency}${asStored} is out of range: at a sample rate of ${sampleRate} Hz, it must be above 0 and below ${nyquist} Hz.`);
  }
  if (q < qMin || q > qMax) {
    throw new RangeError(`The lowpass setting q ${q} is out of range: it must be from ${qMin} to ${qMax} dB.`);
  }
  return { frequency, q };
}

// src/core/calibration.ts
var MEASURED_TEMPO_RANGE = Object.freeze({ min: 90, max: 180 });
function bandOf(bpm) {
  if (bpm < 140) {
    return "from90";
  }
  return bpm < 165 ? "from140" : "from165";
}
var CALIBRATION = Object.freeze({
  tempogram: {
    all: [
      [0.028638, 0.20051],
      [0.055144, 0.372585],
      [0.097521, 0.575647],
      [0.149595, 0.635569],
      [0.20161, 0.690485],
      [0.249703, 0.72767],
      [0.295928, 0.762304],
      [0.341343, 0.765585],
      [0.385679, 0.799125],
      [0.429153, 0.835641],
      [0.470513, 0.845789],
      [0.511768, 0.869486],
      [0.553363, 0.884798],
      [0.595264, 0.895735],
      [0.638504, 0.910317],
      [0.681735, 0.915421],
      [0.725551, 0.919825],
      [0.772671, 0.936566],
      [0.825921, 0.944951],
      [0.89822, 0.951513]
    ],
    bands: {
      from140: [
        [0.033034, 0.33474],
        [0.070347, 0.6],
        [0.119277, 0.732771],
        [0.172728, 0.746835],
        [0.221609, 0.808451],
        [0.267829, 0.831224],
        [0.314113, 0.845288],
        [0.356172, 0.871921],
        [0.396377, 0.871921],
        [0.434812, 0.907042],
        [0.471061, 0.931083],
        [0.505789, 0.939479],
        [0.542801, 0.939479],
        [0.584486, 0.947257],
        [0.624045, 0.947257],
        [0.663255, 0.960563],
        [0.705149, 0.964838],
        [0.749939, 0.964838],
        [0.800818, 0.971147],
        [0.875589, 0.971147]
      ],
      from165: [
        [0.025208, 0.107843],
        [0.03957, 0.230392],
        [0.060399, 0.323529],
        [0.092567, 0.338235],
        [0.135659, 0.367647],
        [0.181557, 0.5],
        [0.223155, 0.5],
        [0.257036, 0.5],
        [0.290288, 0.5],
        [0.323952, 0.5],
        [0.358273, 0.519608],
        [0.396653, 0.607843],
        [0.434505, 0.644608],
        [0.473727, 0.644608],
        [0.518908, 0.671569],
        [0.562945, 0.720588],
        [0.60891, 0.735294],
        [0.668028, 0.77451],
        [0.745682, 0.872549],
        [0.853984, 0.872549]
      ]
    }
  },
  peaks: {
    all: [
      [0.049989, 0.185357],
      [0.063145, 0.222892],
      [0.072474, 0.267501],
      [0.08232, 0.352641],
      [0.093329, 0.44393],
      [0.105524, 0.544738],
      [0.116928, 0.613531],
      [0.130731, 0.671918],
      [0.145092, 0.692771],
      [0.161133, 0.753012],
      [0.177844, 0.798795],
      [0.19531, 0.81696],
      [0.214063, 0.830862],
      [0.233928, 0.855355],
      [0.257586, 0.890176],
      [0.283525, 0.914041],
      [0.315376, 0.914041],
      [0.349677, 0.923077],
      [0.402366, 0.952028],
      [0.460666, 0.952028]
    ],
    bands: {
      from90: [
        [0.050458, 0.131043],
        [0.06287, 0.155952],
        [0.071476, 0.21056],
        [0.080422, 0.259707],
        [0.090315, 0.323791],
        [0.102045, 0.446849],
        [0.114534, 0.545165],
        [0.127676, 0.612985],
        [0.142688, 0.650763],
        [0.159642, 0.708015],
        [0.17782, 0.786123],
        [0.195999, 0.81743],
        [0.215531, 0.839593],
        [0.236985, 0.87341],
        [0.261563, 0.900064],
        [0.288806, 0.928731],
        [0.322089, 0.928731],
        [0.357312, 0.942748],
        [0.410527, 0.95226],
        [0.463758, 0.95229]
      ],
      from140: [
        [0.049556, 0.37037],
        [0.06546, 0.537118],
        [0.07873, 0.636166],
        [0.092901, 0.775599],
        [0.104952, 0.801743],
        [0.115942, 0.846783],
        [0.129333, 0.846783],
        [0.141899, 0.846783],
        [0.15554, 0.846783],
        [0.168455, 0.893636],
        [0.183293, 0.893636],
        [0.199214, 0.893636],
        [0.215719, 0.893636],
        [0.233491, 0.893636],
        [0.253891, 0.924796],
        [0.276331, 0.924796],
        [0.304078, 0.924796],
        [0.333819, 0.924796],
        [0.380988, 0.954148],
        [0.449856, 0.980392]
      ],
      from165: [
        [0.046601, 0.21875],
        [0.059947, 0.275591],
        [0.070681, 0.275591],
        [0.080616, 0.421875],
        [0.09109, 0.4375],
        [0.102163, 0.468504],
        [0.111915, 0.468504],
        [0.122919, 0.476562],
        [0.134567, 0.561659],
        [0.146673, 0.561659],
        [0.160881, 0.561659],
        [0.17397, 0.561659],
        [0.189685, 0.561659],
        [0.207642, 0.561659],
        [0.225608, 0.561659],
        [0.247324, 0.609375],
        [0.277984, 0.670588],
        [0.313866, 0.670588],
        [0.36136, 0.779528],
        [0.439176, 0.804688]
      ]
    }
  }
});
function read(table, raw) {
  const first = table[0];
  if (raw <= first[0]) {
    return first[1];
  }
  for (let i = 1; i < table.length; i += 1) {
    const [x1, y1] = table[i];
    if (raw <= x1) {
      const [x0, y0] = table[i - 1];
      return y0 + (y1 - y0) * (raw - x0) / (x1 - x0);
    }
  }
  return table[table.length - 1][1];
}
function isMeasuredTempoRange(tempoRange) {
  return tempoRange.min === MEASURED_TEMPO_RANGE.min && tempoRange.max === MEASURED_TEMPO_RANGE.max;
}
function calibrate(engine, raw, bpm, tempoRange) {
  if (!isMeasuredTempoRange(tempoRange)) {
    return null;
  }
  if (!(bpm >= MEASURED_TEMPO_RANGE.min && bpm <= MEASURED_TEMPO_RANGE.max)) {
    return null;
  }
  const mapping = CALIBRATION[engine];
  const score = Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0;
  return read(mapping.bands[bandOf(bpm)] ?? mapping.all, score);
}

// src/core/utils.ts
var thresholdDecimals = 1e9;
function thresholdLadder(minValidThreshold2, startThreshold2, thresholdStep2) {
  const rungs = [];
  const maxRungs = Math.max(1, Math.ceil(startThreshold2 / thresholdStep2));
  for (let n = 1; n <= maxRungs; n++) {
    const threshold = Math.round((startThreshold2 - n * thresholdStep2) * thresholdDecimals) / thresholdDecimals;
    rungs.push(threshold);
    if (threshold <= minValidThreshold2) {
      break;
    }
  }
  return rungs;
}
async function descendingOverThresholds(onThreshold, minValidThreshold2 = minValidThreshold, startThreshold2 = startThreshold, thresholdStep2 = thresholdStep) {
  for (const threshold of thresholdLadder(minValidThreshold2, startThreshold2, thresholdStep2)) {
    const shouldExit = await onThreshold(threshold);
    if (shouldExit) {
      break;
    }
  }
}
function computeIndexesToSkip(durationSeconds, sampleRate) {
  return Math.round(durationSeconds * sampleRate);
}

// src/core/tempo.ts
function getTopCandidates(candidates, length = 5) {
  return candidates.sort((a, b) => b.count - a.count).slice(0, length);
}
function identifyIntervals(peaks) {
  const intervals = [];
  for (let n = 0; n < peaks.length; n++) {
    for (let i = 1; i < maxIntervalComparisons; i++) {
      const peakIndex = n + i;
      if (peakIndex >= peaks.length) {
        break;
      }
      const interval = peaks[peakIndex] - peaks[n];
      const foundInterval = intervals.find(
        (intervalCount) => intervalCount.interval === interval
      );
      if (foundInterval) {
        const index = intervals.indexOf(foundInterval);
        intervals[index] = {
          interval: foundInterval.interval,
          count: foundInterval.count + 1
        };
      } else {
        intervals.push({
          interval,
          count: 1
        });
      }
    }
  }
  return intervals;
}
var tempoRangeKeys = Object.freeze(["min", "max"]);
function resolveTempoRange(tempoRange) {
  if (tempoRange === void 0) {
    return { min: minBpmRange, max: maxBpmRange };
  }
  const allowed = tempoRangeKeys;
  const refused = typeof tempoRange === "object" && tempoRange !== null && !Array.isArray(tempoRange) ? Object.keys(tempoRange).find((key) => !allowed.includes(key)) : void 0;
  if (refused !== void 0) {
    throw new TypeError(`Invalid tempoRange: it takes only ${tempoRangeKeys.join(" and ")}, not ${refused}.`);
  }
  const min = tempoRange?.min;
  const max = tempoRange?.max;
  const isPositiveFinite = (value) => typeof value === "number" && Number.isFinite(value) && value > 0;
  if (!isPositiveFinite(min) || !isPositiveFinite(max)) {
    throw new RangeError(
      `Invalid tempoRange: min and max must be positive finite numbers (got min=${String(min)}, max=${String(max)}).`
    );
  }
  if (max < min * 2) {
    throw new RangeError(
      `Invalid tempoRange: max (${max}) must be at least twice min (${min}) so that every tempo has an octave inside the range.`
    );
  }
  if (max > maxTempoRangeBpm) {
    throw new RangeError(`Invalid tempoRange: max (${max}) must be at most ${maxTempoRangeBpm} BPM.`);
  }
  if (!Number.isFinite(max / min)) {
    throw new RangeError(`Invalid tempoRange: max / min (${max} / ${min}) is too large, past the largest finite number.`);
  }
  return { min, max };
}
function groupByTempo({
  audioSampleRate,
  intervalCounts,
  tempoRange
}) {
  const { min, max } = resolveTempoRange(tempoRange);
  const groups = /* @__PURE__ */ new Map();
  const acrossEdge = /* @__PURE__ */ new Map();
  for (const intervalCount of intervalCounts) {
    if (intervalCount.interval === 0) {
      continue;
    }
    let foldedTempo = 60 / (Math.abs(intervalCount.interval) / audioSampleRate);
    while (foldedTempo < min) {
      foldedTempo *= 2;
    }
    while (foldedTempo > max) {
      foldedTempo /= 2;
    }
    addVote(groups, foldedTempo, intervalCount.count);
    if (foldedTempo * 2 > max) {
      addVote(acrossEdge, foldedTempo * 2, intervalCount.count);
    }
    if (foldedTempo / 2 < min) {
      addVote(acrossEdge, foldedTempo / 2, intervalCount.count);
    }
  }
  return withConfidence(groups, acrossEdge);
}
function addVote(groups, tempo, count) {
  const key = Math.round(tempo);
  const votes = groups.get(key) ?? { count: 0, weightedSum: 0 };
  groups.set(key, { count: votes.count + count, weightedSum: votes.weightedSum + count * tempo });
}
function withConfidence(groups, acrossEdge) {
  let totalVotes = 0;
  for (const { count } of groups.values()) {
    totalVotes += count;
  }
  return [...groups].map(([tempo, { count }]) => {
    const keys = [tempo - 1, tempo, tempo + 1];
    const window = keys.map((key) => groups.get(key));
    const support = window.reduce((sum, votes) => sum + (votes?.count ?? 0), 0);
    const folded = [...window, ...keys.map((key) => acrossEdge.get(key))];
    const foldedSupport = folded.reduce((sum, votes) => sum + (votes?.count ?? 0), 0);
    const weightedSum = folded.reduce((sum, votes) => sum + (votes?.weightedSum ?? 0), 0);
    return {
      tempo,
      // A group of zero-count votes has no mean: its whole BPM is all there is
      exact: foldedSupport > 0 ? weightedSum / foldedSupport : tempo,
      count,
      confidence: totalVotes > 0 ? support / totalVotes : 0
    };
  });
}

// src/core/tempogram.ts
var defaultTempogramTuning = {
  frameRate: 100,
  bands: [30, 200, 500, 1500, 4e3, 1e4],
  compression: 1e3,
  localMeanSeconds: 0.5,
  windowSeconds: 8,
  warmupSeconds: 4,
  updateSeconds: 0.5,
  combBeats: 4,
  halfLifeSeconds: 16,
  halfBeatPenalty: 0,
  thirdBeatPenalty: 0.3,
  priorBpm: 80,
  priorOctaves: 1.7,
  // The contract's lock band and dwell time: the tempogram's stable rule is what they were taken from
  stableSeconds: HYSTERESIS.lockAfterSeconds,
  stableAgreement: 0.8,
  stableTolerance: HYSTERESIS.lockBand,
  stableSalience: 0.15,
  stableMargin: 1.25,
  readingSalience: 0.02
};
var defaultTempogramRange = { min: 90, max: 180 };
var gridRatio = 1.01;
var loudnessDecay = 0.9995;
var minimumLoudness = 0.05;
var smoothingWeights = [1 / 9, 2 / 9, 3 / 9, 2 / 9, 1 / 9];
var maxCandidates = 5;
function createFft(size) {
  const cosines = new Float64Array(size / 2);
  const sines = new Float64Array(size / 2);
  const reversed = new Uint32Array(size);
  const bits = Math.log2(size);
  for (let i = 0; i < size / 2; i += 1) {
    cosines[i] = Math.cos(2 * Math.PI * i / size);
    sines[i] = -Math.sin(2 * Math.PI * i / size);
  }
  for (let i = 0; i < size; i += 1) {
    let value = 0;
    for (let bit = 0; bit < bits; bit += 1) {
      value = value << 1 | i >> bit & 1;
    }
    reversed[i] = value;
  }
  return function fft(re, im) {
    for (let i = 0; i < size; i += 1) {
      const j = reversed[i];
      if (j > i) {
        const swapped = re[i];
        re[i] = re[j];
        re[j] = swapped;
        const swappedIm = im[i];
        im[i] = im[j];
        im[j] = swappedIm;
      }
    }
    for (let half = 1; half < size; half *= 2) {
      const step = size / (2 * half);
      for (let start = 0; start < size; start += 2 * half) {
        for (let k = 0; k < half; k += 1) {
          const a = start + k;
          const b = a + half;
          const wr = cosines[k * step];
          const wi = sines[k * step];
          const tr = re[b] * wr - im[b] * wi;
          const ti = re[b] * wi + im[b] * wr;
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
        }
      }
    }
  };
}
function tempogramFftSize(sampleRate) {
  return 2 ** Math.round(Math.log2(0.023 * sampleRate));
}
function assertTempogramSampleRate(sampleRate) {
  if (!Number.isFinite(sampleRate) || !(sampleRate >= tempogramMinSampleRate)) {
    throw new RangeError(
      `Invalid sample rate: ${sampleRate}. The tempogram needs at least ${tempogramMinSampleRate} Hz, the lowest rate at which its FFT has a bin above DC.`
    );
  }
}
function createOnsetStage(sampleRate, frameRate, tuning) {
  const fftSize = tempogramFftSize(sampleRate);
  const bins = fftSize / 2;
  const fft = createFft(fftSize);
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const previousLog = new Float64Array(bins);
  const nyquist = sampleRate / 2;
  const edges = tuning.bands.map((hz) => Math.min(bins, Math.max(1, Math.round(hz / nyquist * bins))));
  const bandCount = edges.length - 1;
  const localMeans = new Float64Array(bandCount);
  const meanStep = 1 / (tuning.localMeanSeconds * frameRate);
  let loudness = minimumLoudness;
  let hasPrevious = false;
  function frame() {
    im.fill(0);
    fft(re, im);
    let peak = 0;
    let total = 0;
    for (let bin = 1; bin < bins; bin += 1) {
      const power = re[bin] * re[bin] + im[bin] * im[bin];
      re[bin] = power;
      peak = power > peak ? power : peak;
      total += power;
    }
    if (!Number.isFinite(total)) {
      return 0;
    }
    loudness = Math.max(Math.sqrt(peak), loudness * loudnessDecay, minimumLoudness);
    const scale = tuning.compression / loudness;
    let strength = 0;
    for (let band = 0; band < bandCount; band += 1) {
      const first = edges[band];
      const end = edges[band + 1];
      let flux = 0;
      for (let bin = first; bin < end; bin += 1) {
        const logarithm = Math.log(1 + scale * Math.sqrt(re[bin]));
        const rise = logarithm - previousLog[bin];
        previousLog[bin] = logarithm;
        flux += rise > 0 ? rise : 0;
      }
      flux /= Math.max(1, end - first);
      localMeans[band] += meanStep * (flux - localMeans[band]);
      const novelty = flux - localMeans[band];
      strength += novelty > 0 ? novelty : 0;
    }
    if (!hasPrevious) {
      hasPrevious = true;
      return 0;
    }
    return strength;
  }
  function reset() {
    previousLog.fill(0);
    localMeans.fill(0);
    loudness = minimumLoudness;
    hasPrevious = false;
  }
  return { frame, re, fftSize, reset };
}
function createTempoGrid(range, frameRate, tuning) {
  const size = Math.floor(Math.log(range.max / range.min) / Math.log(gridRatio)) + 1;
  const harmonics = tuning.combBeats;
  const tempos = new Float64Array(size);
  const prior = new Float64Array(size);
  const lags = new Float64Array(size * harmonics);
  const windowFrames = Math.round(tuning.windowSeconds * frameRate);
  let maxLag = 0;
  for (let i = 0; i < size; i += 1) {
    const tempo = range.min * gridRatio ** i;
    tempos[i] = tempo;
    prior[i] = Math.exp(-0.5 * (Math.log2(tempo / tuning.priorBpm) / tuning.priorOctaves) ** 2);
    for (let k = 0; k < harmonics; k += 1) {
      const lag = (k + 1) * 60 * frameRate / tempo;
      lags[i * harmonics + k] = lag;
      maxLag = lag < windowFrames - 1 && lag > maxLag ? lag : maxLag;
    }
  }
  return { tempos, prior, lags, harmonics, maxLag: Math.ceil(maxLag) + 1 };
}
function isLocalPeak(values, i) {
  const left = i > 0 ? values[i - 1] : Number.NEGATIVE_INFINITY;
  const right = i < values.length - 1 ? values[i + 1] : Number.NEGATIVE_INFINITY;
  return values[i] > 0 && values[i] >= left && values[i] >= right;
}
function createTempogramDetector({
  sampleRate,
  tempoRange,
  tuning: overrides
}) {
  assertTempogramSampleRate(sampleRate);
  const tuning = { ...defaultTempogramTuning, ...overrides };
  const hop = Math.round(sampleRate / tuning.frameRate);
  const frameRate = sampleRate / hop;
  const onset = createOnsetStage(sampleRate, frameRate, tuning);
  const grid = createTempoGrid(tempoRange ?? defaultTempogramRange, frameRate, tuning);
  const { fftSize } = onset;
  const hann = Float64Array.from({ length: fftSize }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / fftSize));
  const samplesRing = new Float32Array(fftSize);
  const windowFrames = Math.round(tuning.windowSeconds * frameRate);
  const ossRing = new Float32Array(2 * windowFrames);
  const recent = new Float64Array(smoothingWeights.length);
  const centred = new Float64Array(windowFrames);
  const autocorrelation = new Float64Array(grid.maxLag + 1);
  const salience = new Float64Array(grid.tempos.length);
  const accumulated = new Float64Array(grid.tempos.length);
  const ranking = new Float64Array(grid.tempos.length);
  const updateFrames = Math.max(1, Math.round(tuning.updateSeconds * frameRate));
  const warmupFrames = Math.round(tuning.warmupSeconds * frameRate);
  const memory = 0.5 ** (tuning.updateSeconds / tuning.halfLifeSeconds);
  const agreementFrames = Math.max(1, Math.round(tuning.stableSeconds / tuning.updateSeconds));
  const frameTempos = new Float64Array(agreementFrames);
  let samplesWritten = 0;
  let sinceHop = 0;
  let frames = 0;
  let accumulatedWeight = 0;
  let tempogramFrames = 0;
  let stableTempo = 0;
  function computeOnsetStrength() {
    const { re } = onset;
    const position = samplesWritten % fftSize;
    for (let i = 0; i < fftSize; i += 1) {
      re[i] = samplesRing[(position + i) % fftSize] * hann[i];
    }
    return onset.frame();
  }
  function ingest(onsetStrength) {
    recent[frames % recent.length] = onsetStrength;
    let strength = 0;
    for (let i = 0; i < recent.length; i += 1) {
      strength += recent[(frames + recent.length - i) % recent.length] * smoothingWeights[i];
    }
    const slot = frames % windowFrames;
    ossRing[slot] = strength;
    ossRing[slot + windowFrames] = strength;
    frames += 1;
    return frames >= warmupFrames && (frames - warmupFrames) % updateFrames === 0 ? tempogramFrame() : null;
  }
  function correlationAt(lag) {
    const low = Math.floor(lag);
    return autocorrelation[low] + (lag - low) * (autocorrelation[low + 1] - autocorrelation[low]);
  }
  function computeSalience() {
    const length = Math.min(frames, windowFrames);
    const first = frames <= windowFrames ? 0 : frames % windowFrames;
    let mean = 0;
    for (let i = 0; i < length; i += 1) {
      mean += ossRing[first + i];
    }
    mean /= length;
    for (let i = 0; i < length; i += 1) {
      centred[i] = ossRing[first + i] - mean;
    }
    const lagEnd = Math.min(grid.maxLag, length - 1);
    for (let lag = 0; lag <= lagEnd; lag += 1) {
      let sum = 0;
      for (let i = lag; i < length; i += 1) {
        sum += centred[i] * centred[i - lag];
      }
      autocorrelation[lag] = sum * length / (length - lag);
    }
    const energy = autocorrelation[0];
    if (energy < 1e-12) {
      return false;
    }
    const { lags, harmonics } = grid;
    for (let i = 0; i < salience.length; i += 1) {
      let sum = 0;
      let weight = 0;
      for (let k = 0; k < harmonics; k += 1) {
        const lag = lags[i * harmonics + k];
        if (lag >= lagEnd) {
          break;
        }
        sum += correlationAt(lag);
        weight += 1;
      }
      const comb = weight > 0 ? sum / (weight * energy) : 0;
      const beat = lags[i * harmonics];
      const between = tuning.halfBeatPenalty * correlationAt(beat / 2) + tuning.thirdBeatPenalty * correlationAt(beat / 3);
      salience[i] = comb - (between > 0 ? between : 0) / energy;
    }
    return true;
  }
  function bestOf(values) {
    let best = -1;
    let bestValue = 0;
    for (let i = 0; i < values.length; i += 1) {
      const value = values[i] * grid.prior[i];
      if (value > bestValue) {
        bestValue = value;
        best = i;
      }
    }
    return best;
  }
  function accumulate() {
    accumulatedWeight = accumulatedWeight * memory + 1;
    for (let i = 0; i < accumulated.length; i += 1) {
      const positive = salience[i] > 0 ? salience[i] : 0;
      accumulated[i] = accumulated[i] * memory + positive;
      ranking[i] = accumulated[i] / accumulatedWeight * grid.prior[i];
    }
  }
  function refinedTempo(i) {
    if (i === 0 || i === ranking.length - 1) {
      return grid.tempos[i];
    }
    const denominator = ranking[i - 1] - 2 * ranking[i] + ranking[i + 1];
    const offset = denominator === 0 ? 0 : 0.5 * (ranking[i - 1] - ranking[i + 1]) / denominator;
    return grid.tempos[i] * gridRatio ** offset;
  }
  function collectCandidates() {
    const peaks = [];
    for (let i = 0; i < ranking.length; i += 1) {
      if (isLocalPeak(ranking, i)) {
        peaks.push(i);
      }
    }
    return peaks.sort((a, b) => ranking[b] - ranking[a]).slice(0, maxCandidates).map((i) => ({
      tempo: Math.round(refinedTempo(i)),
      exact: refinedTempo(i),
      count: Math.round(ranking[i] * 1e3),
      confidence: Math.min(1, accumulated[i] / accumulatedWeight)
    })).filter((candidate) => candidate.confidence >= tuning.readingSalience);
  }
  function agreesOverTime(tempo) {
    if (tempogramFrames < agreementFrames) {
      return false;
    }
    let agreeing = 0;
    for (let i = 0; i < agreementFrames; i += 1) {
      agreeing += Math.abs(frameTempos[i] - tempo) <= tuning.stableTolerance * tempo ? 1 : 0;
    }
    return agreeing >= tuning.stableAgreement * agreementFrames;
  }
  function tempogramFrame() {
    if (!computeSalience()) {
      frameTempos[tempogramFrames % agreementFrames] = 0;
      tempogramFrames += 1;
      stableTempo = 0;
      return { candidates: [], isStable: false, isNewlyStable: false, frameTempo: 0, leads: false };
    }
    const frameBest = bestOf(salience);
    const frameTempo = frameBest < 0 ? 0 : grid.tempos[frameBest];
    frameTempos[tempogramFrames % agreementFrames] = frameTempo;
    tempogramFrames += 1;
    accumulate();
    const candidates = collectCandidates();
    const top = candidates[0];
    const rival = candidates[1];
    const leads = top !== void 0 && top.confidence >= tuning.stableSalience && (rival === void 0 || top.count >= tuning.stableMargin * rival.count);
    const isStable = leads && agreesOverTime(top.tempo);
    const isSameTempo = isStable && Math.abs(top.tempo - stableTempo) <= tuning.stableTolerance * top.tempo;
    const isNewlyStable = isStable && !isSameTempo;
    if (isNewlyStable) {
      stableTempo = top.tempo;
    }
    return { candidates, isStable, isNewlyStable, frameTempo, leads };
  }
  function process(samples) {
    let reading = null;
    for (let i = 0; i < samples.length; i += 1) {
      samplesRing[samplesWritten % fftSize] = samples[i];
      samplesWritten += 1;
      sinceHop += 1;
      if (sinceHop === hop) {
        sinceHop = 0;
        const next = ingest(computeOnsetStrength());
        if (next) {
          reading = reading?.isNewlyStable ? { ...next, isNewlyStable: true } : next;
        }
      }
    }
    return reading;
  }
  function onsetCurve(samples) {
    const curve = new Float32Array(Math.floor(samples.length / hop));
    for (let i = 0; i < samples.length; i += 1) {
      samplesRing[samplesWritten % fftSize] = samples[i];
      samplesWritten += 1;
      if (samplesWritten % hop === 0) {
        curve[samplesWritten / hop - 1] = computeOnsetStrength();
      }
    }
    return curve;
  }
  function reset() {
    onset.reset();
    samplesRing.fill(0);
    ossRing.fill(0);
    recent.fill(0);
    accumulated.fill(0);
    frameTempos.fill(0);
    samplesWritten = 0;
    sinceHop = 0;
    frames = 0;
    accumulatedWeight = 0;
    tempogramFrames = 0;
    stableTempo = 0;
  }
  return {
    candidates: collectCandidates,
    process,
    ingest,
    onsetCurve,
    progress: () => Math.min(1, frames / warmupFrames),
    reset
  };
}
var shortestRecordingSeconds = 1.5;
function detectTempogram(channelData, sampleRate, tempoRange) {
  const range = resolveTempoRange(tempoRange);
  const { frameRate, warmupSeconds } = defaultTempogramTuning;
  assertTempogramSampleRate(sampleRate);
  const seconds = channelData.length / sampleRate;
  if (seconds < shortestRecordingSeconds) {
    return [];
  }
  const detector = createTempogramDetector({
    sampleRate,
    tempoRange: range,
    tuning: {
      halfLifeSeconds: Number.POSITIVE_INFINITY,
      // A frame short of the end: rounding must not ask for more frames than the file holds
      warmupSeconds: Math.min(warmupSeconds, seconds - 1 / frameRate)
    }
  });
  detector.process(channelData);
  return detector.candidates();
}

// src/core/peak-detection.ts
function findPeaksAtThreshold({
  audioSampleRate,
  data,
  threshold,
  offset = 0
}) {
  if (threshold < 0 || threshold > 1) {
    throw new Error(
      "Invalid threshold: " + threshold + ". Threshold must be between 0 and 1."
    );
  }
  if (audioSampleRate <= 0) {
    throw new Error(
      "Invalid sample rate: " + audioSampleRate + ". Sample rate must be positive."
    );
  }
  const peaks = [];
  const skipForwardIndexes = computeIndexesToSkip(
    peakSkipDuration,
    audioSampleRate
  );
  if (!(skipForwardIndexes >= 1)) {
    throw new RangeError(
      `Invalid sample rate: ${audioSampleRate}. The peaks engine needs at least ${peaksMinSampleRate} Hz, where the skip after a peak is a whole sample.`
    );
  }
  const { length } = data;
  for (let i = offset; i < length; i += 1) {
    if (data[i] > threshold) {
      peaks.push(i);
      i += skipForwardIndexes - 1;
    }
  }
  return {
    peaks,
    threshold
  };
}
async function findPeaks({
  audioSampleRate,
  channelData
}) {
  if (audioSampleRate <= 0) {
    throw new Error(
      `Invalid sample rate: ${audioSampleRate}. Sample rate must be positive.`
    );
  }
  if (!channelData || channelData.length === 0) {
    throw new Error("Invalid channel data: buffer is empty or undefined.");
  }
  let validPeaks = [];
  let validThreshold = 0;
  await descendingOverThresholds(async (threshold) => {
    const { peaks } = findPeaksAtThreshold({
      audioSampleRate,
      data: channelData,
      threshold
    });
    if (peaks.length < minPeaks) {
      return false;
    }
    validPeaks = peaks;
    validThreshold = threshold;
    return true;
  });
  return {
    peaks: validPeaks,
    threshold: validThreshold
  };
}
function levelReference(data, audioSampleRate) {
  const window = computeIndexesToSkip(peakSkipDuration, audioSampleRate);
  if (!(window >= 1)) {
    throw new RangeError(`Invalid sample rate: ${audioSampleRate}. The peaks engine needs at least ${peaksMinSampleRate} Hz.`);
  }
  const count = Math.ceil(data.length / window);
  const maxima = new Float32Array(count);
  for (let w = 0; w < count; w += 1) {
    const end = Math.min(data.length, (w + 1) * window);
    let maximum = 0;
    for (let i = w * window; i < end; i += 1) {
      if (data[i] > maximum) {
        maximum = data[i];
      }
    }
    maxima[w] = maximum;
  }
  if (count === 0) {
    return 0;
  }
  maxima.sort();
  return maxima[Math.floor((count - 1) * levelPercentile / 100)];
}
async function findPeaksRelativeToLevel({
  audioSampleRate,
  channelData
}) {
  const level = levelReference(channelData, audioSampleRate);
  if (!(level >= silenceFloor && level < 1)) {
    return { peaks: [], threshold: 0 };
  }
  let validPeaks = [];
  let validThreshold = 0;
  await descendingOverThresholds(async (rung) => {
    const { peaks, threshold } = findPeaksAtThreshold({
      audioSampleRate,
      data: channelData,
      threshold: rung * level
    });
    if (peaks.length < minPeaks) {
      return false;
    }
    validPeaks = peaks;
    validThreshold = threshold;
    return true;
  });
  return {
    peaks: validPeaks,
    threshold: validThreshold
  };
}

// src/core/engine.ts
var defaultEngine = "tempogram";
var isRecord2 = (value) => typeof value === "object" && value !== null;
var refusedRealtimeLowpass = "the realtime analyzer takes none. Realtime peaks has a fixed lowpass inside analyzer.input; for another, connect getBiquadFilter(audioContext, {frequency, q}) to analyzer.node. Only analyzeFullBuffer and analyzeChannelData take engine.lowpass";
var removedOptions = /* @__PURE__ */ new Map([
  ["detector", "use engine: 'peaks' or 'tempogram'"],
  ["continuousAnalysis", "use engine: {name: 'peaks', restartAfterSeconds}"],
  ["stabilizationTime", "use engine: {name: 'peaks', restartAfterSeconds}"],
  ["muteTimeInIndexes", "it has no replacement: remove it"],
  ["tempogramMode", "use engine: {name: 'tempogram', mode: 'measured'}"],
  ["frequencyValue", "with analyzeFullBuffer or analyzeChannelData, use engine: {name: 'peaks', lowpass: {frequency}}. Only they take one: realtime peaks has a fixed lowpass inside analyzer.input"],
  ["qualityValue", "with analyzeFullBuffer or analyzeChannelData, use engine: {name: 'peaks', lowpass: {q}}. Only they take one: realtime peaks has a fixed lowpass inside analyzer.input"]
]);
var optionKeys = Object.freeze({
  realtime: Object.freeze(["engine", "tempoRange", "processorUrl", "liveInput", "debug"]),
  offline: Object.freeze(["engine", "tempoRange"])
});
var misplacedOptions = Object.freeze({
  realtime: /* @__PURE__ */ new Map([
    ["lowpass", refusedRealtimeLowpass],
    ["restartAfterSeconds", "it is a setting of peaks, given as engine: {name: 'peaks', restartAfterSeconds}"],
    ["mode", "it is a setting of the tempogram, given as engine: {name: 'tempogram', mode: 'measured'}"]
  ]),
  offline: /* @__PURE__ */ new Map([
    ["lowpass", "it is a setting of peaks, given as engine: {name: 'peaks', lowpass}"],
    ["processorUrl", "only createRealtimeBpmAnalyzer takes it"],
    ["liveInput", "only createRealtimeBpmAnalyzer takes it"],
    ["debug", "only createRealtimeBpmAnalyzer takes it, since whole-buffer analysis emits no events"]
  ])
});
var engineKeys = Object.freeze({
  realtime: Object.freeze({
    peaks: Object.freeze(["name", "restartAfterSeconds"]),
    tempogram: Object.freeze(["name", "mode"])
  }),
  offline: Object.freeze({
    peaks: Object.freeze(["name", "lowpass"])
  })
});
var refusedEngineKeys = Object.freeze({
  realtime: /* @__PURE__ */ new Map([
    ["lowpass", refusedRealtimeLowpass],
    ["restartAfterSeconds", "only peaks takes it: the tempogram's memory of past tempos fades on its own, so it follows a tempo change"],
    ["mode", "only the tempogram takes it"]
  ]),
  offline: /* @__PURE__ */ new Map([
    ["restartAfterSeconds", "whole-buffer analysis has no stream to follow: it analyses the buffer in one call, so nothing restarts"],
    ["mode", "only the realtime tempogram takes it"]
  ])
});
function assertEngineKeys(value, path, allowed) {
  const refused = Object.keys(value).find((key) => !allowed.includes(key));
  if (refused === void 0) {
    return;
  }
  const settings = allowed.filter((key) => key !== "name");
  const where = path === "realtime" ? "Realtime" : "Whole-buffer";
  const advice = refusedEngineKeys[path].get(refused) ?? `it takes only ${settings.join(" and ")}`;
  throw new TypeError(`${where} engine ${String(value.name)} takes no setting ${refused}: ${advice}.`);
}
function assertNoRemovedOptions(options) {
  if (!isRecord2(options)) {
    return;
  }
  const name = Object.keys(options).find((key) => removedOptions.has(key));
  if (name !== void 0) {
    throw new TypeError(`The option ${name} was removed in v6: ${removedOptions.get(name)}.`);
  }
}
function assertOptions(options, path) {
  if (options === void 0 || options === null) {
    return;
  }
  if (!isRecord2(options) || Array.isArray(options)) {
    throw new TypeError(`The options are an object, not ${kindOf(options)}.`);
  }
  assertNoRemovedOptions(options);
  const allowed = optionKeys[path];
  const refused = Object.keys(options).find((key) => !allowed.includes(key));
  if (refused === void 0) {
    return;
  }
  const where = path === "realtime" ? "createRealtimeBpmAnalyzer takes" : "analyzeFullBuffer and analyzeChannelData take";
  const listed = `${allowed.slice(0, -1).join(", ")} and ${allowed[allowed.length - 1]}`;
  const advice = misplacedOptions[path].get(refused) ?? `${path === "realtime" ? "its" : "their"} options are ${listed}`;
  throw new TypeError(`${where} no option ${refused}: ${advice}.`);
}
function resolveEngine(engine, tempoRange) {
  const range = resolveTempoRange(tempoRange);
  const value = engine ?? defaultEngine;
  if (value === "peaks" || value === "tempogram") {
    return { engine: { name: value }, tempoRange: range };
  }
  if (!isRecord2(value) || value.name !== "peaks" && value.name !== "tempogram") {
    throw new RangeError(`Invalid engine: ${JSON.stringify(value)}. Use 'peaks' or 'tempogram'.`);
  }
  assertEngineKeys(value, "realtime", engineKeys.realtime[value.name]);
  if (value.name === "peaks") {
    const { restartAfterSeconds } = value;
    if (restartAfterSeconds === void 0) {
      return { engine: { name: "peaks" }, tempoRange: range };
    }
    if (typeof restartAfterSeconds !== "number" || !Number.isFinite(restartAfterSeconds) || restartAfterSeconds <= 0) {
      throw new RangeError(`Invalid engine.restartAfterSeconds: ${JSON.stringify(restartAfterSeconds)}. Use a positive number of seconds.`);
    }
    return { engine: { name: "peaks", restartAfterSeconds }, tempoRange: range };
  }
  const { mode } = value;
  if (mode !== void 0 && mode !== "measured") {
    throw new RangeError(`Invalid engine.mode: ${JSON.stringify(mode)}. Use 'measured'.`);
  }
  const { min, max } = defaultTempogramRange;
  if (mode === "measured" && tempoRange !== void 0 && (range.min !== min || range.max !== max)) {
    throw new RangeError(`engine mode 'measured' searches ${min} to ${max} BPM, and tempoRange asks for another range.`);
  }
  return { engine: { name: "tempogram" }, tempoRange: range };
}
function resolveOfflineEngine(engine, sampleRate) {
  const value = engine ?? defaultEngine;
  if (value === "tempogram") {
    return { name: value, lowpass: {} };
  }
  if (value === "peaks") {
    assertPeaksSampleRate(sampleRate);
    return { name: value, lowpass: {} };
  }
  if (!isRecord2(value) || value.name !== "peaks") {
    throw new RangeError(`Invalid engine: ${JSON.stringify(value)}. Use 'peaks', 'tempogram' or {name: 'peaks', lowpass}.`);
  }
  assertEngineKeys(value, "offline", engineKeys.offline.peaks);
  const { lowpass } = value;
  resolveLowpass(lowpass, sampleRate);
  assertPeaksSampleRate(sampleRate);
  const settings = lowpass ?? {};
  return { name: "peaks", lowpass: { frequency: settings.frequency, q: settings.q } };
}
function assertPeaksSampleRate(sampleRate) {
  if (!(sampleRate >= peaksMinSampleRate)) {
    throw new RangeError(
      `Invalid sample rate: ${sampleRate}. The peaks engine needs at least ${peaksMinSampleRate} Hz, where the skip after a peak is a whole sample.`
    );
  }
}
function toReading(tempos, audio, engine, tempoRange, calibrated = true) {
  const top = tempos[0];
  if (top === void 0) {
    return null;
  }
  const candidates = tempos.slice(0, 5).map((tempo, index) => Object.freeze({
    bpm: tempo.tempo,
    relation: index === 0 ? "top" : relationTo(top.tempo, tempo.tempo)
  }));
  return Object.freeze({
    bpm: top.tempo,
    bpmExact: top.exact,
    // The engine's raw score, mapped to the chance this reading is right, or null when the reading's tempo or the
    // analysis's range is outside the measured tempo range, or the calibration never saw such a reading
    confidence: calibrated ? calibrate(engine, top.confidence, top.tempo, tempoRange) : null,
    candidates: Object.freeze(candidates),
    audio: Object.freeze({ from: audio.from, to: audio.to, contextTime: audio.contextTime }),
    engine
  });
}

// src/core/detect-tempo.ts
async function detectTempo(channelData, sampleRate, tempoRange) {
  const fixed = await findPeaks({
    audioSampleRate: sampleRate,
    channelData
  });
  if (fixed.peaks.length > 0) {
    return { tempos: temposOf(fixed.peaks, sampleRate, tempoRange), calibrated: true };
  }
  const relative = await findPeaksRelativeToLevel({
    audioSampleRate: sampleRate,
    channelData
  });
  return { tempos: temposOf(relative.peaks, sampleRate, tempoRange), calibrated: false };
}
function temposOf(peaks, sampleRate, tempoRange) {
  const intervals = identifyIntervals(peaks);
  const tempos = groupByTempo({
    audioSampleRate: sampleRate,
    intervalCounts: intervals,
    tempoRange
  });
  return getTopCandidates(tempos);
}

// src/core/offline.ts
async function analyzeSamples(channelData, sampleRate, options, lowpass) {
  assertFiniteSamples(channelData);
  assertOptions(options, "offline");
  const engine = resolveOfflineEngine(options?.engine, sampleRate);
  const tempoRange = resolveTempoRange(options?.tempoRange);
  const audio = { from: 0, to: channelData.length / sampleRate, contextTime: null };
  if (engine.name === "tempogram") {
    return toReading(detectTempogram(channelData, sampleRate, tempoRange), audio, "tempogram", tempoRange);
  }
  const filtered = await lowpass(engine.lowpass);
  const { tempos, calibrated } = await detectTempo(filtered, sampleRate, tempoRange);
  return toReading(tempos, audio, "peaks", tempoRange, calibrated);
}
function assertFiniteSamples(channelData) {
  for (let i = 0; i < channelData.length; i += 1) {
    if (!Number.isFinite(channelData[i])) {
      throw new Error(`Invalid channel data: sample ${i} is ${channelData[i]}, and every sample must be a finite number.`);
    }
  }
}

// src/core/offline-pipeline.ts
function getBiquadFilter(context, options) {
  const { frequency, q } = resolveLowpass(options, context.sampleRate);
  const lowpass = context.createBiquadFilter();
  lowpass.type = "lowpass";
  lowpass.frequency.value = frequency;
  lowpass.Q.value = q;
  return lowpass;
}
async function getOfflineLowPassSource(buffer, options) {
  const { length, numberOfChannels, sampleRate } = buffer;
  const offlineAudioContext = new OfflineAudioContext(
    numberOfChannels,
    length,
    sampleRate
  );
  const source = offlineAudioContext.createBufferSource();
  source.buffer = buffer;
  const lowpass = getBiquadFilter(offlineAudioContext, options);
  source.connect(lowpass);
  lowpass.connect(offlineAudioContext.destination);
  source.start(0);
  const audioBuffer = await offlineAudioContext.startRendering();
  return audioBuffer;
}
async function analyzeFullBuffer(originalBuffer, options) {
  if (!originalBuffer || originalBuffer.length === 0) {
    throw new Error("Invalid audio buffer: buffer is empty or undefined.");
  }
  if (originalBuffer.sampleRate <= 0) {
    throw new Error(
      `Invalid sample rate: ${originalBuffer.sampleRate}. Sample rate must be positive.`
    );
  }
  return analyzeSamples(originalBuffer.getChannelData(0), originalBuffer.sampleRate, options, async (lowpass) => {
    const filtered = await getOfflineLowPassSource(originalBuffer, lowpass);
    return filtered.getChannelData(0);
  });
}

// src/index.ts
async function createRealtimeBpmAnalyzer(audioContext, options) {
  assertOptions(options, "realtime");
  const { processorUrl, liveInput, debug = false } = options ?? {};
  assertProcessorUrl(processorUrl);
  assertLiveInput(liveInput);
  if (typeof debug !== "boolean") {
    throw new TypeError("debug must be a boolean");
  }
  const { engine, tempoRange } = resolveEngine(options?.engine, options?.tempoRange);
  const processorOptions = { engine, tempoRange, debug, liveInput: liveInput !== void 0, protocol: PROTOCOL };
  const processorNode = await setupAudioWorkletNode(audioContext, realtimeBpmProcessorName, processorOptions, processorUrl);
  const analyzer = engine.name === "tempogram" ? constructAnalyzer(processorNode, void 0, liveInput) : constructAnalyzer(processorNode, () => {
    const lowpass = getBiquadFilter(audioContext);
    lowpass.connect(processorNode);
    return lowpass;
  }, liveInput);
  await audioContext.resume();
  await whenReady(analyzer);
  return analyzer;
}
function assertProcessorUrl(processorUrl) {
  if (processorUrl === void 0 || processorUrl instanceof URL) {
    return;
  }
  if (typeof processorUrl !== "string" || processorUrl.trim() === "") {
    throw new TypeError("processorUrl must be a non-empty string or a URL");
  }
}
function assertLiveInput(liveInput) {
  if (liveInput === void 0) {
    return;
  }
  if (typeof liveInput !== "object" || liveInput === null || !("kind" in liveInput) || liveInput.kind !== "audio") {
    throw new TypeError("liveInput must be an audio MediaStreamTrack");
  }
}
async function setupAudioWorkletNode(audioContext, processorName, processorOptions, processorUrl) {
  const objectUrl = processorUrl === void 0 ? URL.createObjectURL(new Blob([generated_processor_default], { type: "application/javascript" })) : void 0;
  const moduleUrl = objectUrl ?? String(processorUrl);
  try {
    await audioContext.audioWorklet.addModule(moduleUrl);
    return new AudioWorkletNode(audioContext, processorName, {
      processorOptions
    });
  } catch (err) {
    throw new Error(
      `Failed to load realtime-bpm-analyzer worklet: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err }
    );
  } finally {
    if (objectUrl !== void 0) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}
export {
  BpmAnalyzer,
  RELATION_TOLERANCE,
  analyzeFullBuffer,
  createRealtimeBpmAnalyzer,
  getBiquadFilter
};
//# sourceMappingURL=index.esm.js.map
