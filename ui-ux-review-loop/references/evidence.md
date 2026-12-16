# 本地证据与对照

项目负责在受控环境采集。每轮使用独立目录，保存 UTF-8 的 `evidence.json` 及同目录下的 `<id>.png`。一张图对应一个视口下的一次状态。截图不能包含真实私聊、凭据或不适合共享的内容。

```json
{
  "suite": "示例任务",
  "version": "build-1",
  "environment": "Chrome 158 · macOS · zh-CN · fixture-1",
  "task": "比较两位服务者并从详情返回",
  "frames": [{
    "id": "return-390",
    "title": "第二位详情返回后",
    "path": "比较 → 第二位 → 返回",
    "checks": [
      {"id":"position","label":"保留当前位置","observed":"回到了第一位","pass":false,"next":"确认仍在原有列表位置"},
      {"id":"priority","label":"能否辨识最重要的差异","observed":"同屏有两个主要操作","pass":null,"next":"请目标用户说明选择依据"}
    ]
  }]
}
```

- 使用稳定的画面 ID 和检查 ID。画面 ID 允许英文、数字、连字符与下划线。设计版本写在 version，浏览器版本、设备、语言、样本规则与固定时间写在 environment。改变任务或判断口径时另立基线。
- pass 只能为 true、false 或 null。人工判断或证据不足用 null。脚本找不到应有控件时记录失败，采集器本身出错则明确报错，不能假装完成。
- 在本技能根目录执行 `node scripts/report.cjs 本轮目录 [上轮目录]`，也可在项目脚本中 require 该文件并调用 `report(dir, base)`。只读输入，写出当前目录的 index.html 与 summary.json。输出文件已存在时使用新目录。
- 版本不同且有图片变化时另生成 blind.html，先看匿名图，记录判断后再看 summary.json 的 keys。左右顺序按组随机。PNG 文件哈希不同只提示复核，图片尺寸、任务或环境不一致则停止比较。同版本复跑时只标出差异待核，不做设计盲评。将素材与样式变更纳入版本标识。
- CLI 退出 1 表示执行错误，2 表示缺失旧检查或原通过项不再通过。退出 0 表示采集与比较完成，基线失败、持续失败、新增失败与待评数仍需按 summary.json 和项目验收规则处理。
- 整个目录一起保留。新基线由评审结论选定，避免以最后一次运行无条件覆盖。
