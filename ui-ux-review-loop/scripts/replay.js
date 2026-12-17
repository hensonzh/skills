// Self-contained for offline review. One relative clock, independent media offsets.
function bindMotion(root, sources) {
  const videos = [...root.querySelectorAll("video")];
  const offsets = videos.map((v) => Number(v.dataset.at));
  const lo = -Number(root.dataset.before),
    hi = Number(root.dataset.after);
  const step = Number(root.dataset.step);
  const panel = document.createElement("div");
  panel.className = "replay";
  panel.innerHTML = `<button type="button">播放</button><button type="button">0.25×</button><button type="button">上一步</button><button type="button">触发点</button><button type="button">下一步</button><output></output><input type="range" aria-label="相对触发时间，毫秒" min="${lo}" max="${hi}" step="1">`;
  root.append(panel);
  const bar = panel.querySelector("input"),
    out = panel.querySelector("output");
  let raf,
    generation = 0,
    initialized = false;
  function display(t) {
    bar.value = Math.round(t);
    out.textContent = (t > 0 ? "+" : "") + Math.round(t) + " ms";
  }
  function stop() {
    generation++;
    cancelAnimationFrame(raf);
    videos.forEach((v) => v.pause());
  }
  function seek(t) {
    stop();
    t = Math.max(lo, Math.min(hi, t));
    videos.forEach((v, i) => {
      if (!initialized) v.src = sources[v.dataset.clip];
      v.currentTime = (offsets[i] + t) / 1000;
    });
    initialized = true;
    display(t);
  }
  async function play(speed) {
    seek(lo);
    const token = generation;
    try {
      await Promise.all(
        videos.map((v) => {
          v.playbackRate = speed;
          return v.play();
        }),
      );
      if (token !== generation) return;
      function tick() {
        const now = videos[0].currentTime * 1000 - offsets[0];
        if (now >= hi || videos.some((v) => v.ended)) {
          seek(hi);
          if (now < hi - 60) out.textContent = "请核对片段时长";
          return;
        }
        display(now);
        raf = requestAnimationFrame(tick);
      }
      tick();
    } catch {
      if (token === generation) {
        stop();
        out.textContent = "无法播放，请核对录屏";
      }
    }
  }
  bar.oninput = () => seek(Number(bar.value));
  const actions = [
    () => play(1),
    () => play(0.25),
    () => seek(+bar.value - step),
    () => seek(0),
    () => seek(+bar.value + step),
  ];
  panel.querySelectorAll("button").forEach((b, i) => (b.onclick = actions[i]));
  seek(lo);
  return stop;
}
