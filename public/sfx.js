// Tiny synthesized sound effects (no audio files needed).
window.SFX = (() => {
  let ctx = null;
  const unlock = () => {
    try {
      ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
      if (ctx.state === 'suspended') ctx.resume();
    } catch (e) { ctx = null; }
  };
  function tone(freq, start, dur, type = 'sine', vol = 0.2) {
    if (!ctx) return;
    const t = ctx.currentTime + start;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(ctx.destination);
    o.start(t);
    o.stop(t + dur + 0.05);
  }
  const sounds = {
    buzz: () => { tone(880, 0, 0.25, 'square', 0.15); tone(1320, 0.05, 0.25, 'square', 0.1); },
    correct: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.09, 0.35, 'triangle', 0.25)),
    wrong: () => { tone(160, 0, 0.6, 'sawtooth', 0.18); tone(120, 0.05, 0.6, 'sawtooth', 0.14); },
    dailyDouble: () => [392, 523, 659, 784, 1047, 1319, 1568].forEach((f, i) => tone(f, i * 0.07, 0.3, 'triangle', 0.2)),
    open: () => tone(1200, 0, 0.12, 'sine', 0.15),
    reveal: () => { tone(440, 0, 0.3, 'triangle', 0.15); tone(330, 0.15, 0.4, 'triangle', 0.15); },
    timeUp: () => [0, 0.25, 0.5].forEach((s) => tone(660, s, 0.18, 'square', 0.15)),
    join: () => { tone(988, 0, 0.12, 'sine', 0.15); tone(1319, 0.08, 0.2, 'sine', 0.15); },
    start: () => [523, 659, 784].forEach((f, i) => tone(f, i * 0.12, 0.4, 'triangle', 0.2)),
    final: () => [392, 494, 587, 784].forEach((f, i) => tone(f, i * 0.18, 0.6, 'triangle', 0.2)),
    think: () => [523, 698, 523, 349, 523, 698, 523].forEach((f, i) => tone(f, i * 0.4, 0.35, 'sine', 0.12)),
    gameover: () => [523, 523, 523, 659, 784, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.14, 0.4, 'triangle', 0.22)),
  };
  return { unlock, play: (name) => { if (ctx && sounds[name]) sounds[name](); } };
})();
