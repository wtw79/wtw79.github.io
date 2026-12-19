/* 剧本智能体 · 静态剧本工作区配置（演示用，可在此修改后重新部署）
   Knowledge API Key 放在静态页中用于只读轮询「剧本库」；演示后请轮换。
   提交给 Agent 的 Webhook 默认已配置为 agent_inbox 地址；可在页面「连接设置」中临时覆盖，点「恢复默认」会回到这里配置的默认值。
*/
window.SCREENPLAY_CONFIG = {
  apiBase: 'https://api.dify.ai/v1',
  datasetId: '4d690acb-7e2e-4c35-8f16-4a6b8b4bb256',
  apiKey: 'dataset-VZ94mX8X4tJ4EmWDJE2pUpup',
  submitWebhookUrl: 'https://trigger.ai-plugin.io/triggers/webhook/H3vNs9TG43Ut-_IBEIBKFEj4'
};
