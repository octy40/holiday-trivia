// Gentle falling snow behind the game.
(() => {
  const c = document.getElementById('snow');
  if (!c) return;
  const x = c.getContext('2d');
  let w, h, flakes;
  function size() {
    w = c.width = innerWidth;
    h = c.height = innerHeight;
    const n = Math.min(120, Math.round(w * h / 18000));
    flakes = Array.from({ length: n }, () => ({ x: Math.random() * w, y: Math.random() * h, r: 1 + Math.random() * 2.5, s: 0.3 + Math.random() * 0.9, d: Math.random() * Math.PI * 2 }));
  }
  function step() {
    x.clearRect(0, 0, w, h);
    x.fillStyle = 'rgba(255,255,255,.8)';
    for (const f of flakes) {
      f.y += f.s;
      f.d += 0.01;
      f.x += Math.sin(f.d) * 0.4;
      if (f.y > h) { f.y = -5; f.x = Math.random() * w; }
      x.beginPath();
      x.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      x.fill();
    }
    requestAnimationFrame(step);
  }
  addEventListener('resize', size);
  size();
  step();
})();
