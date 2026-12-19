/* 剧本智能体 · 静态剧本工作区配置（演示用，可在此修改后重新部署）
   Knowledge API Key 放在静态页中用于只读轮询「剧本库」；演示后请轮换。
   Agent WebApp 地址与提交给 Agent 的 Webhook 都有默认值；连接设置中的临时覆盖可通过「恢复默认」回到这里的默认配置。
*/
window.SCREENPLAY_CONFIG = {
  apiBase: 'https://api.dify.ai/v1',
  datasetId: '4d690acb-7e2e-4c35-8f16-4a6b8b4bb256',
  apiKey: 'dataset-VZ94mX8X4tJ4EmWDJE2pUpup',
  agentUrl: 'https://udify.app/agent/9mMESbY7SLLR50IJ',
  submitWebhookUrl: 'https://trigger.ai-plugin.io/triggers/webhook/H3vNs9TG43Ut-_IBEIBKFEj4'
};
