# Grill Sense（カメラ焼け具合チェッカー）

カメラのAI判定と、網の温度×焼いた時間の計算を組み合わせて、レバー・ホルモンの食べごろを判断するWebアプリ（PWA）です。
スマホで開いて「ホーム画面に追加」すると、アプリとして使えます。

- AIモデル：[TaiweiCiou1102/YakinikuAI](https://github.com/TaiweiCiou1102/YakinikuAI) の学習済みモデル（YOLOv8）を、作者のリポジトリから直接読み込んでいます。このリポジトリにはモデルを含めていません。
- 推論：[onnxruntime-web](https://github.com/microsoft/onnxruntime) でブラウザの中で実行します。

時間は網の温度と厚さからの概算で、カメラは表面の色しか見えません。内臓は中心部75℃で1分以上が加熱の目安（厚生労働省）です。最後は断面で確かめてください。
