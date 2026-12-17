"use strict";
const fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto"),
  assert = require("node:assert/strict");
const read = (dir, name) => fs.readFileSync(path.join(dir, name));
const write = (dir, name, value) =>
  fs.writeFileSync(path.join(dir, name), value, { flag: "wx" });
const digest = (data) => crypto.createHash("sha256").update(data).digest("hex");
const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (ch) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        ch
      ],
  );
function load(dir) {
  const d = JSON.parse(read(dir, "evidence.json"));
  for (const k of ["suite", "environment", "version", "task"])
    assert(typeof d[k] === "string" && d[k].trim(), `Missing ${k}`);
  assert(d.frames?.length, "No frames");
  const ids = new Set();
  for (const f of d.frames) {
    assert(
      /^[a-zA-Z0-9_-]+$/.test(f.id) && !ids.has(f.id) && f.title,
      "Invalid or duplicate frame",
    );
    ids.add(f.id);
    const png = read(dir, f.id + ".png");
    assert(
      png.subarray(0, 8).toString("hex") === "89504e470d0a1a0a",
      "PNG required",
    );
    f.hash = digest(png);
    f.size = png.readUInt32BE(16) + "×" + png.readUInt32BE(20);
    assert(Array.isArray(f.checks) && f.checks.length, "No checks in " + f.id);
    if (f.interaction !== undefined) {
      const { video, events, motion } = f.interaction;
      if (motion !== undefined) {
        assert(
          video &&
            motion &&
            ["atMs", "beforeMs", "afterMs", "stepMs"].every(
              (k) => Number.isSafeInteger(motion[k]) && motion[k] > 0,
            ) &&
            motion.beforeMs <= motion.atMs &&
            motion.stepMs <= motion.beforeMs + motion.afterMs,
          "Invalid motion window for " + f.id,
        );
      }
      assert(
        Array.isArray(events) && events.length >= 2,
        "Need at least two events for " + f.id,
      );
      let last = -1;
      for (const e of events) {
        assert(
          Number.isSafeInteger(e.ms) &&
            e.ms >= 0 &&
            e.ms >= last &&
            typeof e.label === "string" &&
            e.label.trim(),
          "Invalid timeline for " + f.id,
        );
        last = e.ms;
      }
      if (video !== undefined) {
        assert(
          typeof video === "string" &&
            /^[a-zA-Z0-9_-]+\.(mp4|webm)$/.test(video),
          "Invalid video name",
        );
        const file = fs.lstatSync(path.join(dir, video));
        assert(file.isFile() && file.size > 0, "Missing recording for " + f.id);
      }
    }
    const rules = new Set();
    for (const c of f.checks) {
      assert(
        typeof c.id === "string" &&
          c.id &&
          !rules.has(c.id) &&
          c.label &&
          c.observed != null &&
          [true, false, null].includes(c.pass),
        "Invalid check in " + f.id,
      );
      rules.add(c.id);
    }
  }
  return d;
}
const layout = (
  title,
  body,
) => `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>
*{box-sizing:border-box}body{margin:auto;padding:32px 5% 90px;max-width:1160px;background:#fafaf7;color:#1c2928;font:16px/1.67 -apple-system,"PingFang SC",sans-serif;overflow-wrap:anywhere}
a{color:#006759;text-underline-offset:4px}h1,h2,h3{line-height:1.33}h1{font-size:clamp(24px,4vw,38px)}h2{font-size:21px}p{margin:.55em 0}small,figcaption{color:#536764;font-size:14px}nav{display:flex;gap:12px 22px;flex-wrap:wrap;margin:20px 0}section{border-top:1px solid #b9c9c5;margin-top:28px;padding-top:12px;break-inside:avoid}
article{display:grid;grid-template-columns:minmax(170px,30%) 1fr;gap:5%;align-items:start}img{width:100%;height:auto;display:block;border:1px solid #dce1e0}figure{margin:0}figcaption{margin:5px 0}ol{padding-left:1.4em}li{margin-bottom:12px}b{font-weight:600}strong{color:#006554}.bad{color:#b12e1d}.pending{color:#7c5919}.pair{display:grid;grid-template-columns:1fr 1fr;gap:16px;max-width:800px;margin:auto}aside{background:#e6f0ec;padding:14px 18px;margin:16px 0}summary{cursor:pointer}details{margin:14px 0}
@media(max-width:600px){article{display:block}article img{width:min(240px,100%);margin:auto}.pair{gap:6px}h2{font-size:18px}body{font-size:15px}}@media print{nav{display:none}body{font-size:12px;padding:0}}
</style><body id="top"><header><small>UI / UX　·　体验评审</small><h1>${esc(title)}</h1></header>${body}</body></html>`;
function report(dir, base) {
  const current = load(dir),
    previous = base && load(base);
  if (previous)
    for (const k of ["suite", "environment", "task"])
      assert.equal(previous[k], current[k], `Incompatible ${k}`);
  const repeat = previous?.version === current.version;
  const old = new Map(previous?.frames.map((f) => [f.id, f]));
  const totals = {
    frames: current.frames.length,
    passed: 0,
    failed: 0,
    pending: 0,
    changed: 0,
    regressions: 0,
    fixed: 0,
  };
  const pairs = [],
    keys = [],
    results = [],
    links = [],
    missing = [];
  const problems = new Map();
  const clips = new Map();
  function clip(dir, file) {
    const key = path.join(dir, file);
    if (!clips.has(key))
      clips.set(
        key,
        "data:video/" +
          (file.endsWith(".mp4") ? "mp4" : "webm") +
          ";base64," +
          read(dir, file).toString("base64"),
      );
    return [...clips.keys()].indexOf(key);
  }
  const blocks = current.frames.map((f) => {
    const prior = old.get(f.id);
    old.delete(f.id);
    if (prior)
      assert.equal(f.size, prior.size, "Different dimensions for " + f.id);
    const changed = prior && prior.hash !== f.hash;
    const state = changed
      ? repeat
        ? "同版本截图有差异，需复核"
        : "截图有变化"
      : prior
        ? "截图一致"
        : previous
          ? "新增场景"
          : "基线";
    if (changed) totals.changed++;
    const motion = f.interaction?.motion;
    const prevMotion = prior?.interaction?.motion;
    if (prevMotion && !motion) missing.push(f.id + " / motion");
    const compareMotion = motion && prevMotion && !repeat;
    if (compareMotion) {
      for (const field of ["beforeMs", "afterMs", "stepMs"])
        assert.equal(
          motion[field],
          prevMotion[field],
          "Different motion " + field + " for " + f.id,
        );
    }
    if ((changed && !repeat) || compareMotion) {
      const leftNew = !!crypto.randomInt(2);
      const title = esc(f.title) + " · " + f.size;
      if (compareMotion) {
        const videos = (
          leftNew
            ? [
                [dir, f],
                [base, prior],
              ]
            : [
                [base, prior],
                [dir, f],
              ]
        )
          .map(([d, frame], i) => {
            const it = frame.interaction;
            return `<figure><figcaption>${i ? "B" : "A"}</figcaption><video playsinline muted data-at="${it.motion.atMs}" data-clip="${clip(d, it.video)}"></video></figure>`;
          })
          .join("");
        pairs.push(
          `<section class="motion" data-before="${motion.beforeMs}" data-after="${motion.afterMs}" data-step="${motion.stepMs}"><h2>${title}</h2><div class="pair">${videos}</div></section>`,
        );
      } else {
        const images = (leftNew ? [dir, base] : [base, dir])
          .map(
            (d, i) =>
              `<figure><figcaption>${i ? "B" : "A"}</figcaption><img loading="lazy" alt="${i ? "B" : "A"}" src="data:image/png;base64,${read(d, f.id + ".png").toString("base64")}"></figure>`,
          )
          .join("");
        pairs.push(
          `<section><h2>${esc(f.title)} · ${f.size}</h2><div class="pair">${images}</div></section>`,
        );
      }
      keys.push({ id: f.id, candidate: leftNew ? "A" : "B" });
    }
    const checks = new Map(prior?.checks.map((c) => [c.id, c]));
    const list = f.checks
      .map((c) => {
        const before = checks.get(c.id);
        checks.delete(c.id);
        const lost = before?.pass === true && c.pass !== true;
        const fixed = before?.pass === false && c.pass === true;
        if (lost) totals.regressions++;
        if (fixed) totals.fixed++;
        totals[c.pass === null ? "pending" : c.pass ? "passed" : "failed"]++;
        if (c.pass === false) {
          const key = c.label;
          if (!problems.has(key)) problems.set(key, []);
          problems
            .get(key)
            .push(`<a href="#f-${f.id}">${esc(f.title)} · ${f.size}</a>`);
        }
        const delta = lost
          ? "原通过项失效"
          : fixed
            ? "已修复"
            : before?.pass === false && c.pass === false
              ? "仍未通过"
              : previous && !before
                ? "新增检查"
                : "";
        const was =
          before && String(c.observed) !== String(before.observed)
            ? `<p><small>上轮　${esc(before.observed)}</small></p>`
            : "";
        return `<li><strong class="${c.pass === null ? "pending" : c.pass ? "" : "bad"}">${c.pass === null ? "待评" : c.pass ? "通过" : "失败"} ${delta}</strong>　<b>${esc(c.label)}</b><p>${esc(c.observed)}</p>${was}${c.pass !== true && c.next ? `<small>复测　${esc(c.next)}</small>` : ""}</li>`;
      })
      .join("");
    for (const rule of checks.keys()) missing.push(f.id + " / " + rule);
    if (prior?.interaction && !f.interaction)
      missing.push(f.id + " / timeline");
    if (prior?.interaction?.video && !f.interaction?.video)
      missing.push(f.id + " / video");
    const interaction = f.interaction;
    const replay = interaction
      ? `<details><summary>动态证据 · ${interaction.events.length} 个事件</summary>
      ${interaction.video ? `<video style="display:block;max-width:100%;max-height:60vh" controls playsinline preload="none" src="${esc(interaction.video)}"></video>` : ""}
      <ol>${interaction.events.map((e) => `<li>${(e.ms / 1000).toFixed(2)} 秒　${esc(e.label)}</li>`).join("")}</ol></details>`
      : "";
    results.push({ id: f.id, hash: f.hash, state });
    links.push(`<a href="#f-${f.id}">${esc(f.title)} · ${f.size}</a>`);
    return `<section id="f-${f.id}"><small>${f.size}　/　${state}　·　<a href="#top">目录</a></small><h2>${esc(f.title)}</h2><article><a href="${f.id}.png"><img loading="lazy" alt="${esc(f.title)}" src="${f.id}.png"></a><div>${f.path ? `<small>${esc(f.path)}</small>` : ""}<ol>${list}</ol>${replay}</div></article></section>`;
  });
  missing.push(...old.keys());
  totals.missing = missing.length;
  const player = clips.size
    ? `<style>.pair video{display:block;width:100%;height:min(55vh,610px);object-fit:contain;background:#edf0ee}.replay{display:flex;flex-wrap:wrap;align-items:center;gap:8px;max-width:800px;margin:14px auto}.replay button{font:inherit;border:1px solid #bbc9c5;border-radius:8px;background:white;padding:8px;cursor:pointer}.replay input{width:100%}</style>
    <script>${read(__dirname, "replay.js")}
    const sources=${JSON.stringify([...clips.values()])};
    const observer=new IntersectionObserver(items=>{for(const {target,isIntersecting} of items){
      if(isIntersecting && !target.stop)target.stop=bindMotion(target,sources);
      if(!isIntersecting)target.stop?.();
    }});
    document.querySelectorAll(".motion").forEach(el=>observer.observe(el));</script>`
    : "";
  if (pairs.length)
    write(
      dir,
      "blind.html",
      layout(
        "匿名对照",
        `<p>${esc(current.task)}</p><p>先独立记录每组的第一落点、预期动作、选择理由与偏好，可选无差异。各组顺序独立随机。</p>${pairs.join("")}${player}`,
      ),
    );
  const header = `<p>${esc(current.task)}</p><small>${esc(current.environment)}<br>当前版本　${esc(current.version)}${previous ? "　/　上轮　" + esc(previous.version) : ""}</small>
 <aside><b>${totals.frames} 个画面　·　${totals.passed} 项通过　·　${totals.failed} 项失败　·　${totals.pending} 项待评</b>
 ${previous ? `<p>截图变化 ${totals.changed}　已修复 ${totals.fixed}　原通过项失效 ${totals.regressions}　缺失 ${totals.missing}</p>` : ""}
 <small>按画面逐项统计，重复尺寸分别计数。截图哈希只说明文件变化。待评项需要结合任务判断。</small></aside>
 ${
   repeat && totals.changed
     ? `<p class="pending">同版本复跑存在图像差异，需复核渲染和动态内容。未生成改版盲评。</p><p>${results
         .filter((r) => r.state.includes("需复核"))
         .map((r) => `<a href="#f-${r.id}">${r.id}</a>`)
         .join("　")}</p>`
     : ""
 }
 ${missing.length ? `<p class="bad">本轮未覆盖　${esc(missing.join("、"))}</p>` : ""}
 ${pairs.length ? '<p><a href="blind.html">查看匿名对照</a>　评完再查 summary.json 中的 keys。</p>' : ""}
 ${problems.size ? `<h2>未通过的检查</h2>${[...problems].map(([label, anchors]) => `<p><b>${esc(label)}</b></p><p><small>${anchors.join("　")}</small></p>`).join("")}` : ""}
 <details><summary>全部页面与尺寸（${totals.frames}）</summary><nav>${links.join("")}</nav></details>`;
  write(dir, "index.html", layout(current.suite, header + blocks.join("")));
  const summary = { totals, missing, results, keys };
  write(dir, "summary.json", JSON.stringify(summary, null, 2));
  return totals;
}
module.exports = report;
if (require.main === module) {
  const [dir, base] = process.argv.slice(2);
  if (!dir) throw Error("Usage: node report.cjs RUN_DIR [BASE_DIR]");
  const totals = report(dir, base);
  console.log(totals);
  if (totals.missing || totals.regressions) process.exitCode = 2;
}
