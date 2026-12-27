// src/core/consts.ts
var realtimeBpmProcessorName = "realtime-bpm-processor";
var startThreshold = 0.95;
var minValidThreshold = 0.2;
var minPeaks = 15;
var requiredPeaks = minPeaks + 1;
var thresholdStep = 0.05;
var maxKeptPeaks = 256;
var minBpmRange = 90;
var maxBpmRange = 180;
var maxTempoRangeBpm = 2 ** 31 - 1;
var peakSkipDuration = 0.25;
var peaksMinSampleRate = 2;
var tempogramMinSampleRate = 122.97509238026915;
var maxIntervalComparisons = 10;
var defaultBufferSize = 4096;
var stableWarmUpSeconds = 10;
var defaultMuteTimeInIndexes = 1e4;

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
function generateThresholdMap(initialValueFactory, minValidThreshold2 = minValidThreshold, startThreshold2 = startThreshold, thresholdStep2 = thresholdStep) {
  const object = {};
  for (const threshold of thresholdLadder(minValidThreshold2, startThreshold2, thresholdStep2)) {
    object[threshold.toString()] = initialValueFactory();
  }
  return object;
}
function generateValidPeaksModel(minValidThreshold2 = minValidThreshold, startThreshold2 = startThreshold, thresholdStep2 = thresholdStep) {
  return generateThresholdMap(
    () => [],
    minValidThreshold2,
    startThreshold2,
    thresholdStep2
  );
}
function generateNextIndexPeaksModel(minValidThreshold2 = minValidThreshold, startThreshold2 = startThreshold, thresholdStep2 = thresholdStep) {
  return generateThresholdMap(
    () => 0,
    minValidThreshold2,
    startThreshold2,
    thresholdStep2
  );
}
function chunkAggregator(bufferSize = defaultBufferSize) {
  const buffer = new Float32Array(bufferSize);
  let bytesWritten = 0;
  return function(pcmData) {
    if (bytesWritten >= bufferSize) {
      bytesWritten = 0;
    }
    const writable = Math.min(pcmData.length, bufferSize - bytesWritten);
    buffer.set(pcmData.subarray(0, writable), bytesWritten);
    bytesWritten += writable;
    const full = bytesWritten >= bufferSize;
    return {
      isBufferFull: full,
      // Full case: return the shared buffer (safe because RealTimeBpmProcessor's
      // analysisInProgress guard prevents a second analyzeChunk from reading
      // the buffer while a new chunk is being written).
      // Partial case: zero-copy view matching the written length.
      buffer: full ? buffer : buffer.subarray(0, bytesWritten),
      bufferSize
    };
  };
}
function computeIndexesToSkip(durationSeconds, sampleRate2) {
  return Math.round(durationSeconds * sampleRate2);
}

// src/core/kick-detector.ts
var kickTuning = Object.freeze({
  lowHz: 30,
  highHz: 150,
  hopSeconds: 25e-4,
  windowSeconds: 0.01,
  confirmSeconds: 75e-4,
  referenceSeconds: 0.06,
  riseDb: 10.5,
  gateDb: 6,
  floorDb: -60,
  memorySeconds: 3.5,
  refractorySeconds: 0.08
});
var kickFundamentalHz = 60;
var section = (b0, b1, b2, a1, a2) => ({ b0, b1, b2, a1, a2, x1: 0, x2: 0, y1: 0, y2: 0 });
function lowpass(cutoff, sampleRate2) {
  const w0 = 2 * Math.PI * cutoff / sampleRate2;
  const alpha = Math.sin(w0) / Math.SQRT2;
  const cos = Math.cos(w0);
  const a0 = 1 + alpha;
  return section((1 - cos) / 2 / a0, (1 - cos) / a0, (1 - cos) / 2 / a0, -2 * cos / a0, (1 - alpha) / a0);
}
function highpass(cutoff, sampleRate2) {
  const k = Math.tan(Math.PI * cutoff / sampleRate2);
  return section(1 / (1 + k), -1 / (1 + k), 0, (k - 1) / (k + 1), 0);
}
function run(s, x) {
  const y = s.b0 * x + s.b1 * s.x1 + s.b2 * s.x2 - s.a1 * s.y1 - s.a2 * s.y2;
  s.x2 = s.x1;
  s.x1 = x;
  s.y2 = s.y1;
  s.y1 = y;
  return y;
}
function rest(s) {
  s.x1 = 0;
  s.x2 = 0;
  s.y1 = 0;
  s.y2 = 0;
}
function phase(s, w) {
  const re = (b0, b1, b2) => b0 + b1 * Math.cos(w) + b2 * Math.cos(2 * w);
  const im = (b1, b2) => -(b1 * Math.sin(w) + b2 * Math.sin(2 * w));
  return Math.atan2(im(s.b1, s.b2), re(s.b0, s.b1, s.b2)) - Math.atan2(im(s.a1, s.a2), re(1, s.a1, s.a2));
}
function groupDelay(sections, frequency, sampleRate2) {
  const w = 2 * Math.PI * frequency / sampleRate2;
  const dw = 1e-6;
  const total = (at) => sections.reduce((sum, s) => sum + phase(s, at), 0);
  let difference = total(w + dw) - total(w);
  difference -= 2 * Math.PI * Math.round(difference / (2 * Math.PI));
  return -difference / dw / sampleRate2;
}
var fromDb = (db) => 10 ** (db / 10);
function createKickDetector(sampleRate2, overrides = {}) {
  const tuning = { ...kickTuning, ...overrides };
  const top = Math.min(tuning.highHz, sampleRate2 / 4);
  const sections = [highpass(Math.min(tuning.lowHz, top / 2), sampleRate2), lowpass(top, sampleRate2), lowpass(top, sampleRate2)];
  const delay = groupDelay(sections, kickFundamentalHz, sampleRate2);
  const hop = Math.max(1, Math.round(tuning.hopSeconds * sampleRate2));
  const windowHops = Math.max(1, Math.round(tuning.windowSeconds * sampleRate2 / hop));
  const confirmHops = Math.max(1, Math.round(tuning.confirmSeconds * sampleRate2 / hop));
  const referenceHops = Math.max(1, Math.round(tuning.referenceSeconds * sampleRate2 / hop));
  const size = referenceHops + windowHops + confirmHops + 1;
  const ring = new Float64Array(size);
  const peaks = new Float64Array(size);
  const rise = fromDb(tuning.riseDb);
  const gate = fromDb(-tuning.gateDb);
  const floor = fromDb(tuning.floorDb) / 2;
  const refractoryHops = Math.ceil(tuning.refractorySeconds * sampleRate2 / hop);
  const memoryHops = Math.round(tuning.memorySeconds * sampleRate2 / hop);
  const remembered = Math.floor(memoryHops / refractoryHops) + 1;
  const kickHops = new Float64Array(remembered).fill(-Infinity);
  const kickPeaks = new Float64Array(remembered);
  const jumpHops = new Float64Array(remembered).fill(-Infinity);
  const jumpPeaks = new Float64Array(remembered);
  let sum = 0;
  let peak = 0;
  let inHop = 0;
  let hops = 0;
  let judgedFrom = size;
  let kicksHeard = 0;
  let jumpsKept = 0;
  let lastKick = 0;
  let sinceKick = refractoryHops;
  let wasAbove = false;
  function loudest() {
    let most = 0;
    for (let k = 0; k < remembered; k += 1) {
      if (hops - kickHops[k] <= memoryHops) {
        most = Math.max(most, kickPeaks[k]);
      }
    }
    return most;
  }
  function repeats(own) {
    for (let k = 0; k < remembered; k += 1) {
      if (hops - jumpHops[k] <= memoryHops && jumpPeaks[k] > gate * own && own > gate * jumpPeaks[k]) {
        return true;
      }
    }
    return false;
  }
  function loudEnough(own, most) {
    if (most > 0 || kicksHeard === 0) {
      return own > gate * most;
    }
    return own > gate * lastKick || repeats(own);
  }
  function settle() {
    sections.forEach(rest);
    ring.fill(0);
    peaks.fill(0);
    sum = 0;
    peak = 0;
    inHop = 0;
    wasAbove = false;
    judgedFrom = hops + size;
  }
  const energy = (back) => ring[(hops - back) % size];
  function windowAt(back) {
    let total = 0;
    for (let i = back; i < back + windowHops; i += 1) {
      total += energy(i);
    }
    return total / windowHops;
  }
  function judge() {
    sinceKick += 1;
    if (hops < judgedFrom) {
      return null;
    }
    const onsetBack = confirmHops + 1;
    let before = 0;
    for (let back = onsetBack + windowHops; back < size + 1; back += 1) {
      before += energy(back);
    }
    before /= size - onsetBack - windowHops + 1;
    const threshold = rise * before;
    const onset = windowAt(onsetBack);
    const level = windowAt(1);
    const first = !wasAbove;
    wasAbove = onset > threshold;
    if (!wasAbove || !first || sinceKick < refractoryHops || level <= threshold || level <= floor) {
      return null;
    }
    const entered = Math.min(1, Math.max(0, (onset - before) / (level - before)));
    let own = 0;
    for (let back = 1; back <= onsetBack + windowHops; back += 1) {
      own = Math.max(own, peaks[(hops - back) % size]);
    }
    own *= own;
    const most = loudest();
    if (!loudEnough(own, most)) {
      jumpHops[jumpsKept % remembered] = hops;
      jumpPeaks[jumpsKept % remembered] = own;
      jumpsKept += 1;
      return null;
    }
    sinceKick = 0;
    kickHops[kicksHeard % remembered] = hops;
    kickPeaks[kicksHeard % remembered] = own;
    kicksHeard += 1;
    lastKick = own;
    return { strength: Math.sqrt(own / Math.max(most, own)), entered };
  }
  return {
    process(samples, startTime, onKick) {
      for (let i = 0; i < samples.length; i += 1) {
        let y = samples[i];
        for (let k = 0; k < sections.length; k += 1) {
          y = run(sections[k], y);
        }
        sum += y * y;
        peak = Math.max(peak, Math.abs(y));
        inHop += 1;
        if (inHop < hop) {
          continue;
        }
        ring[hops % size] = sum / hop;
        peaks[hops % size] = peak;
        hops += 1;
        if (!Number.isFinite(sum)) {
          settle();
        }
        sum = 0;
        peak = 0;
        inHop = 0;
        const kick = judge();
        if (kick !== null) {
          const onsetEnd = i + 1 - confirmHops * hop;
          const start = onsetEnd - kick.entered * windowHops * hop;
          onKick(startTime + start / sampleRate2 - delay, Math.min(1, kick.strength));
        }
      }
    },
    reset() {
      hops = 0;
      settle();
      kickHops.fill(-Infinity);
      jumpHops.fill(-Infinity);
      kicksHeard = 0;
      jumpsKept = 0;
      lastKick = 0;
      sinceKick = refractoryHops;
    }
  };
}

// src/core/sample-clock.ts
var windowSeconds = 1;
var toleranceSeconds = 0.02;
var longestOwedSeconds = 2;
var pauseSeconds = 0.5;
var behindShare = 0.05;
var windowsToRecover = 3;
var queueGapSeconds = 0.05;
var followWithinSeconds = 0.3;
var windowsToGoBlind = 3;
var lostToStartOverSeconds = 0.3;
var windowsToNotice = 3;
function createSampleClock(sampleRate2) {
  const windowFrames = windowSeconds * sampleRate2;
  const tolerance = toleranceSeconds * sampleRate2;
  const longestOwed = longestOwedSeconds * sampleRate2;
  const pause = pauseSeconds * sampleRate2;
  const blindAfter = windowsToGoBlind * windowFrames;
  const lostToStartOver = lostToStartOverSeconds * sampleRate2;
  const notice = windowsToNotice * windowFrames;
  const queueGap = queueGapSeconds * sampleRate2;
  const followWithin = followWithinSeconds * sampleRate2;
  let offset = null;
  let starting = true;
  let queued = 0;
  let renderedAtQueued = 0;
  let rendered = 0;
  let smallest = Number.POSITIVE_INFINITY;
  let credited = 0;
  let owed = 0;
  let pace = 0;
  let accrued = 0;
  let renderedInWindow = 0;
  let lastDelivered = Number.NEGATIVE_INFINITY;
  let renderedAtLastDelivered = 0;
  let paused = false;
  let behind = false;
  let cleanWindows = 0;
  let renderedAtLastReport = null;
  let renderedAtLock = null;
  let lockPrecedesLoss = false;
  let lostSinceForgotten = 0;
  let mustStartOver = false;
  function startOver() {
    offset = null;
    starting = true;
    queued = 0;
    lastDelivered = Number.NEGATIVE_INFINITY;
    paused = false;
    credited = 0;
    owed = 0;
    smallest = Number.POSITIVE_INFINITY;
  }
  function takeOffset(delivered) {
    if (offset === null) {
      queued = 1;
      renderedAtQueued = rendered;
      return delivered - rendered;
    }
    if (!starting) {
      return offset;
    }
    const since = rendered - renderedAtQueued;
    if (since < queueGap) {
      queued += 1;
      renderedAtQueued = rendered;
      return Math.max(offset, delivered - rendered);
    }
    starting = false;
    return queued >= 2 && since <= followWithin ? Math.max(offset, delivered - rendered) : offset;
  }
  function settle() {
    const gained = smallest - credited;
    if (gained > longestOwed) {
      startOver();
      return gained;
    }
    if (gained >= tolerance) {
      owed = Math.min(longestOwed, owed + gained);
      credited += gained;
      return gained;
    }
    return 0;
  }
  function judge(lost) {
    lostSinceForgotten += lost;
    if (lost >= behindShare * renderedInWindow) {
      if (!behind) {
        lockPrecedesLoss = renderedAtLock !== null && rendered - renderedAtLock >= notice;
      }
      behind = true;
      cleanWindows = 0;
    } else if (behind) {
      cleanWindows += 1;
      behind = cleanWindows < windowsToRecover;
    }
    if (behind && !lockPrecedesLoss && lostSinceForgotten >= lostToStartOver) {
      mustStartOver = true;
    }
  }
  function closeWindow() {
    if (smallest !== Number.POSITIVE_INFINITY) {
      judge(settle());
    }
    pace = owed / renderedInWindow;
    smallest = Number.POSITIVE_INFINITY;
    renderedInWindow = 0;
  }
  function isBlind() {
    return renderedAtLastReport !== null && rendered - renderedAtLastReport > blindAfter;
  }
  function forget() {
    renderedAtLock = null;
    lockPrecedesLoss = false;
    lostSinceForgotten = 0;
    mustStartOver = false;
  }
  return {
    observe(deliveredSeconds) {
      const delivered = deliveredSeconds * sampleRate2;
      if (!Number.isFinite(delivered) || delivered < 0) {
        return;
      }
      renderedAtLastReport = rendered;
      if (delivered < lastDelivered) {
        startOver();
      }
      offset = takeOffset(delivered);
      if (delivered > lastDelivered) {
        if (paused) {
          offset = delivered - rendered - credited;
          smallest = Number.POSITIVE_INFINITY;
          paused = false;
        }
        lastDelivered = delivered;
        renderedAtLastDelivered = rendered;
      } else if (rendered - renderedAtLastDelivered > pause) {
        paused = true;
      }
      if (paused) {
        return;
      }
      const deficit = delivered - offset - rendered;
      smallest = Math.min(smallest, deficit);
    },
    advance(frames) {
      rendered += frames;
      renderedInWindow += frames;
      if (renderedInWindow >= windowFrames) {
        closeWindow();
      }
      accrued = Math.min(accrued + pace * frames, Math.max(owed, frames));
      if (accrued >= frames && owed >= frames) {
        accrued -= frames;
        owed -= frames;
        return true;
      }
      return false;
    },
    isBehind: () => behind,
    isLosing: () => behind || isBlind(),
    offerLock() {
      if (behind || isBlind()) {
        mustStartOver = true;
        return false;
      }
      renderedAtLock = rendered;
      return true;
    },
    takeStartOver() {
      if (!mustStartOver || behind || isBlind()) {
        return false;
      }
      forget();
      return true;
    },
    forget
  };
}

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
function relationTo(top, bpm) {
  const near = (target) => Math.abs(bpm - target) <= target * RELATION_TOLERANCE;
  if (near(top / 2)) {
    return "half";
  }
  return near(top * 2) ? "double" : "other";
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

// src/core/tempo.ts
async function computeBpm({
  audioSampleRate,
  data,
  tempoRange
}) {
  let hasPeaks = false;
  let foundThreshold = minValidThreshold;
  await descendingOverThresholds(async (threshold) => {
    if (hasPeaks) {
      return true;
    }
    if (data[threshold] && data[threshold].length >= requiredPeaks) {
      hasPeaks = true;
      foundThreshold = threshold;
    }
    return false;
  });
  if (hasPeaks && foundThreshold) {
    const intervals = identifyIntervals(data[foundThreshold]);
    const tempos = groupByTempo({ audioSampleRate, intervalCounts: intervals, tempoRange });
    const candidates = getTopCandidates(tempos);
    return { bpm: candidates, threshold: foundThreshold };
  }
  return {
    bpm: [],
    threshold: foundThreshold
  };
}
function computeProgress(data) {
  const mostPeaks = Math.max(0, ...Object.values(data).map((peaks) => peaks.length));
  return Math.min(mostPeaks, requiredPeaks) / requiredPeaks;
}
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
function tempogramFftSize(sampleRate2) {
  return 2 ** Math.round(Math.log2(0.023 * sampleRate2));
}
function assertTempogramSampleRate(sampleRate2) {
  if (!Number.isFinite(sampleRate2) || !(sampleRate2 >= tempogramMinSampleRate)) {
    throw new RangeError(
      `Invalid sample rate: ${sampleRate2}. The tempogram needs at least ${tempogramMinSampleRate} Hz, the lowest rate at which its FFT has a bin above DC.`
    );
  }
}
function createOnsetStage(sampleRate2, frameRate, tuning) {
  const fftSize = tempogramFftSize(sampleRate2);
  const bins = fftSize / 2;
  const fft = createFft(fftSize);
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const previousLog = new Float64Array(bins);
  const nyquist = sampleRate2 / 2;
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
  sampleRate: sampleRate2,
  tempoRange,
  tuning: overrides
}) {
  assertTempogramSampleRate(sampleRate2);
  const tuning = { ...defaultTempogramTuning, ...overrides };
  const hop = Math.round(sampleRate2 / tuning.frameRate);
  const frameRate = sampleRate2 / hop;
  const onset = createOnsetStage(sampleRate2, frameRate, tuning);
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

// src/core/peaks-engine.ts
var PeaksEngine = class {
  constructor(options) {
    /** Rungs under this are dropped: raised to each rung a lock is offered on */
    this.minValidThreshold = minValidThreshold;
    this.validPeaks = generateValidPeaksModel();
    this.nextIndexPeaks = generateNextIndexPeaksModel();
    /** Number of the next chunk, from 1 */
    this.skipIndexes = 1;
    /** Samples analysed since the engine started */
    this.effectiveBufferTime = 0;
    /** Set by a lost pulse: the next lock may come from the rung of the last one */
    this.mayRelockAtFloor = false;
    this.options = options;
  }
  reset() {
    this.minValidThreshold = minValidThreshold;
    this.validPeaks = generateValidPeaksModel();
    this.nextIndexPeaks = generateNextIndexPeaksModel();
    this.skipIndexes = 1;
    this.effectiveBufferTime = 0;
    this.mayRelockAtFloor = false;
  }
  onReadingLost() {
    this.mayRelockAtFloor = true;
  }
  /** Seconds of audio heard before a lock is offered: cut to the restart period, or the restart would come first */
  stableWarmUpSeconds() {
    const { restartAfterSeconds } = this.options;
    return restartAfterSeconds === void 0 ? stableWarmUpSeconds : Math.min(stableWarmUpSeconds, restartAfterSeconds);
  }
  /**
   * Drops the rungs under `minThreshold`, to bound the work, and makes it the floor
   * @param minThreshold A rung of the ladder
   */
  async clearValidPeaks(minThreshold) {
    this.minValidThreshold = minThreshold;
    await descendingOverThresholds(async (threshold) => {
      if (threshold < minThreshold && this.validPeaks[threshold] !== void 0) {
        delete this.validPeaks[threshold];
        delete this.nextIndexPeaks[threshold];
      }
      return false;
    });
  }
  /**
   * Analyses one buffer of lowpassed samples
   * @param channelData The buffer
   * @param bufferSize Samples in it
   * @param sampleRate Sample rate in Hz
   * @returns What this step measured
   */
  async analyze(channelData, bufferSize, sampleRate2) {
    this.effectiveBufferTime += bufferSize;
    const currentMaxIndex = bufferSize * this.skipIndexes;
    const debugPeaks = await this.findPeaks({ sampleRate: sampleRate2, channelData, currentMinIndex: currentMaxIndex - bufferSize, currentMaxIndex });
    this.skipIndexes++;
    const fraction = computeProgress(this.validPeaks);
    const { bpm: candidates, threshold } = await computeBpm({ audioSampleRate: sampleRate2, data: this.validPeaks, tempoRange: this.options.tempoRange });
    const heard = this.effectiveBufferTime / sampleRate2 >= this.stableWarmUpSeconds();
    const fuller = threshold > this.minValidThreshold || this.mayRelockAtFloor && threshold === this.minValidThreshold;
    const lockOffered = candidates.length > 0 && heard && fuller;
    if (lockOffered) {
      this.mayRelockAtFloor = false;
      await this.clearValidPeaks(threshold);
    }
    const firstPeak = candidates.length > 0 ? this.validPeaks[threshold]?.[0] ?? 0 : 0;
    return {
      fresh: true,
      candidates,
      from: firstPeak / sampleRate2,
      pulse: hasPulse(channelData, bufferSize),
      lockOffered,
      progress: fraction,
      // The candidates carry the raw scores the benchmark records to re-fit the calibration
      debug: this.options.debug ? { threshold, floor: this.minValidThreshold, newPeaks: debugPeaks, candidates } : void 0
    };
  }
  /**
   * Finds this chunk's peaks on every rung from the top down to the floor, after each rung's mute window
   * @returns The peaks found, as sample indexes since the engine started, when debug is on
   */
  async findPeaks({ sampleRate: sampleRate2, channelData, currentMinIndex, currentMaxIndex }) {
    const found = [];
    await descendingOverThresholds(async (threshold) => {
      if (this.nextIndexPeaks[threshold] >= currentMaxIndex) {
        return false;
      }
      const offset = Math.max(0, this.nextIndexPeaks[threshold] - currentMinIndex);
      const { peaks, threshold: atThreshold } = findPeaksAtThreshold({ audioSampleRate: sampleRate2, data: channelData, threshold, offset });
      for (const relativeChunkPeak of peaks) {
        const index = currentMinIndex + relativeChunkPeak;
        this.nextIndexPeaks[atThreshold] = index + defaultMuteTimeInIndexes;
        this.validPeaks[atThreshold].push(index);
        if (this.options.debug) {
          found.push({ threshold: atThreshold, index });
        }
      }
      const kept = this.validPeaks[atThreshold];
      if (kept.length > maxKeptPeaks) {
        kept.splice(0, kept.length - maxKeptPeaks);
      }
      return false;
    }, this.minValidThreshold);
    return found;
  }
};
function hasPulse(channelData, bufferSize) {
  const end = Math.min(bufferSize, channelData.length);
  for (let i = 0; i < end; i++) {
    if (channelData[i] > minValidThreshold) {
      return true;
    }
  }
  return false;
}

// src/core/engine.ts
var refusedRealtimeLowpass = "the realtime analyzer takes none. Realtime peaks has a fixed lowpass inside analyzer.input; for another, connect getBiquadFilter(audioContext, {frequency, q}) to analyzer.node. Only analyzeFullBuffer and analyzeChannelData take engine.lowpass";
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
function createEngine(engine, tempoRange, debug) {
  if (engine.name === "peaks") {
    const peaks = new PeaksEngine({ tempoRange, restartAfterSeconds: engine.restartAfterSeconds, debug });
    return {
      name: "peaks",
      analyze: async (channelData, bufferSize, sampleRate2) => peaks.analyze(channelData, bufferSize, sampleRate2),
      restart: () => {
        peaks.reset();
      },
      onReadingLost: () => {
        peaks.onReadingLost();
      }
    };
  }
  let detector;
  return {
    name: "tempogram",
    async analyze(channelData, _bufferSize, sampleRate2) {
      detector ?? (detector = createTempogramDetector({ sampleRate: sampleRate2, tempoRange, tuning: engine.tuning }));
      const reading = detector.process(channelData);
      const candidates = reading?.candidates ?? [];
      return {
        fresh: reading !== null,
        candidates,
        from: 0,
        pulse: candidates.length > 0,
        lockOffered: reading?.isStable ?? false,
        progress: detector.progress(),
        // frameTempo and leads let the benchmark replay the stable rule for other lock bands
        debug: debug && reading ? { candidates, stable: reading.isStable, frameTempo: reading.frameTempo, leads: reading.leads } : void 0
      };
    },
    restart: () => {
      detector?.reset();
    },
    onReadingLost: () => void 0
  };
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

// src/core/tracker.ts
function createTracker(hysteresis) {
  let status = "listening";
  let anchor = 0;
  let outsideSince = null;
  let lastPulseAt = 0;
  let pendingOffer = false;
  let listeningReason = "started";
  const enterListening = (reason) => {
    status = "listening";
    listeningReason = reason;
    outsideSince = null;
    pendingOffer = false;
    return { status, reason };
  };
  const hold = () => ({ status });
  function stepLocked(bpm, input) {
    if (input.lockOffered) {
      anchor = bpm;
    }
    if (Math.abs(bpm - anchor) <= hysteresis.unlockBand * anchor) {
      outsideSince = null;
      return hold();
    }
    outsideSince ?? (outsideSince = input.now);
    if (input.now - outsideSince < hysteresis.unlockAfterSeconds) {
      return hold();
    }
    status = "settling";
    outsideSince = null;
    return { status, reason: "unlocked" };
  }
  function step(input) {
    if (input.pulse) {
      lastPulseAt = input.now;
    }
    if (status === "listening") {
      pendingOffer || (pendingOffer = input.lockOffered);
      if (input.bpm === null || !input.pulse) {
        return hold();
      }
      status = "settling";
      return { status, reason: "first-reading" };
    }
    if (input.now - lastPulseAt >= hysteresis.pulseLostAfterSeconds) {
      return enterListening("pulse-lost");
    }
    if (input.bpm === null) {
      return hold();
    }
    if (status === "locked") {
      return stepLocked(input.bpm, input);
    }
    const offered = input.lockOffered || pendingOffer;
    pendingOffer = false;
    if (!offered) {
      return hold();
    }
    if (!input.acceptLock()) {
      return hold();
    }
    status = "locked";
    anchor = input.bpm;
    outsideSince = null;
    return { status, reason: "locked" };
  }
  return {
    step,
    restart(reason) {
      lastPulseAt = 0;
      pendingOffer = false;
      if (status !== "listening") {
        return enterListening(reason);
      }
      return reason === "audio-lost" && listeningReason !== "audio-lost" ? enterListening(reason) : hold();
    },
    reset() {
      status = "listening";
      listeningReason = "reset";
      anchor = 0;
      outsideSince = null;
      lastPulseAt = 0;
      pendingOffer = false;
    },
    status: () => status
  };
}

// src/core/session.ts
function createSession(options, clock = () => null) {
  const engine = createEngine(options.engine, options.tempoRange, options.debug);
  const tracker = createTracker(options.hysteresis ?? HYSTERESIS);
  const { restartAfterSeconds } = options.engine;
  let epoch = 0;
  let seconds = 0;
  let engineStart = 0;
  const listening = (progress, reason) => ({
    type: "step",
    protocol: PROTOCOL,
    epoch,
    status: "listening",
    progress,
    reason
  });
  function restart(reason) {
    engine.restart();
    clock()?.forget();
    engineStart = seconds;
    const moved = tracker.restart(reason);
    return moved.reason === void 0 ? [] : [listening(0, moved.reason)];
  }
  async function analyze(channelData, bufferSize, sampleRate2, contextTime = null) {
    const messages = [];
    if (restartAfterSeconds !== void 0 && seconds - engineStart >= restartAfterSeconds) {
      messages.push(...restart("tempo-changed"));
    }
    const measuredIn = epoch;
    const step = await engine.analyze(channelData, bufferSize, sampleRate2);
    if (measuredIn !== epoch) {
      return [];
    }
    seconds += bufferSize / sampleRate2;
    if (step.debug !== void 0) {
      messages.push({ type: "debug", protocol: PROTOCOL, epoch, engine: engine.name, data: step.debug });
    }
    const progress = Math.min(1, Math.max(0, step.progress));
    if (!step.fresh) {
      return tracker.status() === "listening" ? [...messages, listening(progress)] : messages;
    }
    const lossClock = clock();
    const top = step.candidates[0];
    const moved = tracker.step({
      now: seconds,
      bpm: top?.tempo ?? null,
      pulse: step.pulse,
      lockOffered: step.lockOffered,
      acceptLock: () => lossClock?.offerLock() ?? true
    });
    if (moved.reason === "pulse-lost" || moved.reason === "unlocked") {
      engine.onReadingLost();
    }
    if (moved.status === "listening") {
      return [...messages, listening(progress, moved.reason)];
    }
    const reading = toReading(step.candidates, { from: Math.min(seconds, engineStart + step.from), to: seconds, contextTime }, engine.name, options.tempoRange);
    if (reading === null) {
      return messages;
    }
    return [...messages, { type: "step", protocol: PROTOCOL, epoch, status: moved.status, reading, reason: moved.reason }];
  }
  return {
    analyze,
    adopt(next) {
      epoch = next;
      seconds = 0;
      engineStart = 0;
      engine.restart();
      clock()?.forget();
      tracker.reset();
      return [{ type: "ready", protocol: PROTOCOL, epoch }];
    },
    restartForLostAudio: () => restart("audio-lost"),
    epoch: () => epoch
  };
}

// src/processor/realtime-bpm-processor.ts
var renderQuantumFrames = 128;
var errorMessage = (error) => error instanceof Error ? error.message : String(error);
var RealTimeBpmProcessor = class extends AudioWorkletProcessor {
  constructor(options) {
    super(options);
    this.session = null;
    this.stopped = false;
    // Guards against re-entrant analysis calls. process() is invoked every render quantum; without this flag, a
    // slow analysis could have several concurrent invocations mutating the session's shared state.
    this.analysisInProgress = false;
    // Made by the first report of a live input's clock: a source the audio thread pulls waits for it and loses nothing.
    this.sampleClock = null;
    // Only an analyzer made with `liveInput` reports a clock: from any other, `delivered` is ignored
    this.liveInput = false;
    this.silentQuantum = new Float32Array(renderQuantumFrames);
    // Hears kicks in every quantum of real input, apart from the analysis: the kick event
    this.kickDetector = createKickDetector(sampleRate);
    // Set while the input has no channels (a source that ended or was disconnected): the kicks start over after it
    this.inputGap = false;
    // Made once, as the detector calls it from inside the render loop
    this.onKick = (contextTime, strength) => {
      this.post({ type: "kick", protocol: PROTOCOL, epoch: this.session.epoch(), contextTime: Math.max(0, contextTime), strength });
    };
    this.aggregate = chunkAggregator();
    this.port.addEventListener("message", this.onMessage.bind(this));
    this.port.start();
    const processorOptions = options.processorOptions;
    if (compatibleProtocol(processorOptions?.protocol) === null) {
      this.fail("ProtocolError", `the analyzer speaks protocol ${describeProtocol(processorOptions?.protocol)}, this processor ${ownProtocol}: a stale processor file?`);
      return;
    }
    this.liveInput = processorOptions.liveInput === true;
    this.session = createSession(processorOptions, () => this.sampleClock);
    this.post({ type: "ready", protocol: PROTOCOL, epoch: 0 });
  }
  /** Every message leaves stamped with when it was sent, for the main thread's epoch watchdog */
  post(message) {
    this.port.postMessage({ ...message, at: currentTime });
  }
  /**
   * Ends the processor with a fatal fault: the main thread stops, whatever epoch it is in
   * @param name The error's name
   * @param message What went wrong
   */
  fail(name, message) {
    if (this.stopped) {
      return;
    }
    this.stopped = true;
    this.post({ type: "fault", protocol: PROTOCOL, epoch: this.session?.epoch() ?? 0, fatal: true, error: { name, message } });
  }
  /**
   * Handle message event
   * @param event Contain event data from main process
   */
  onMessage(event) {
    const data = event?.data;
    if (typeof data !== "object" || data === null || !("type" in data) || this.stopped || this.session === null) {
      return;
    }
    try {
      this.handle(data);
    } catch (error) {
      this.fail("ProcessorError", errorMessage(error));
    }
  }
  handle(data) {
    const protocol = compatibleProtocol(data.protocol);
    if (protocol === null) {
      this.fail("ProtocolError", `host message of protocol ${describeProtocol(data.protocol)}, this processor speaks ${ownProtocol}`);
      return;
    }
    const known = data.type === "reset" || data.type === "stop" || data.type === "delivered";
    if (!known) {
      if (!mayAddTypes(protocol)) {
        this.fail("ProtocolError", `unknown host message type ${JSON.stringify(data.type)} from protocol ${describeProtocol(protocol)}`);
      }
      return;
    }
    if (data.type === "stop") {
      this.stopped = true;
      return;
    }
    if (data.type === "reset") {
      const { epoch } = data;
      if (typeof epoch !== "number" || !Number.isSafeInteger(epoch) || epoch <= this.session.epoch()) {
        this.fail("ProtocolError", `reset to epoch ${String(epoch)}, which is not after ${this.session.epoch()}`);
        return;
      }
      this.session.adopt(epoch).forEach((message) => {
        this.post(message);
      });
      this.kickDetector.reset();
      return;
    }
    if (!this.liveInput) {
      return;
    }
    const { seconds } = data;
    if (typeof seconds !== "number" || !Number.isFinite(seconds)) {
      this.fail("ProtocolError", `delivered ${String(seconds)} seconds, which is not a finite number`);
      return;
    }
    this.sampleClock ?? (this.sampleClock = createSampleClock(sampleRate));
    this.sampleClock.observe(seconds);
  }
  /**
   * Process function to handle chunks of data
   * @param inputs Inputs (the data we need to process)
   * @param _outputs Outputs (not useful for now)
   * @param _parameters Parameters
   * @returns False once stopped, so the browser may drop the processor
   */
  process(inputs, _outputs, _parameters) {
    if (this.stopped || this.session === null) {
      return false;
    }
    try {
      this.render(inputs[0]?.[0]);
    } catch (error) {
      this.fail("ProcessorError", errorMessage(error));
    }
    return !this.stopped;
  }
  render(currentChunk) {
    const owesSilence = this.sampleClock?.advance(renderQuantumFrames) ?? false;
    if (this.sampleClock?.takeStartOver()) {
      this.session.restartForLostAudio().forEach((message) => {
        this.post(message);
      });
      this.kickDetector.reset();
    }
    if (!currentChunk) {
      this.inputGap = true;
      return;
    }
    if (this.inputGap) {
      this.inputGap = false;
      this.kickDetector.reset();
    }
    this.kickDetector.process(currentChunk, currentTime, this.onKick);
    if (owesSilence) {
      this.analyze(this.silentQuantum, true);
    }
    this.analyze(currentChunk);
  }
  /**
   * Aggregates a quantum, and analyzes the buffer when it is full
   * @param currentChunk The quantum
   * @param anotherFollows Whether another quantum is aggregated at once, over the buffer an analysis may still be reading
   */
  analyze(currentChunk, anotherFollows = false) {
    const { isBufferFull, buffer, bufferSize } = this.aggregate(currentChunk);
    if (!isBufferFull || this.analysisInProgress || this.session === null) {
      return;
    }
    this.analysisInProgress = true;
    const session = this.session;
    const measuredIn = session.epoch();
    const contextTime = currentTime + (anotherFollows ? 0 : renderQuantumFrames / sampleRate);
    session.analyze(anotherFollows ? buffer.slice() : buffer, bufferSize, sampleRate, contextTime).then((messages) => {
      if (!this.stopped) {
        messages.forEach((message) => {
          this.post(message);
        });
      }
    }, (error) => {
      this.post({ type: "fault", protocol: PROTOCOL, epoch: measuredIn, fatal: false, error: { name: "AnalysisError", message: errorMessage(error) } });
    }).finally(() => {
      this.analysisInProgress = false;
    });
  }
};
registerProcessor(realtimeBpmProcessorName, RealTimeBpmProcessor);
var realtime_bpm_processor_default = {};
export {
  RealTimeBpmProcessor,
  realtime_bpm_processor_default as default
};
//# sourceMappingURL=realtime-bpm-processor.js.map
