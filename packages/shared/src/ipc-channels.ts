export const IPC_CHANNELS = {
  SETTINGS_GET: "tranquility:settings:get",
  SETTINGS_UPDATE: "tranquility:settings:update",
  SETTINGS_CHANGED: "tranquility:settings:changed",
  STATE_GET: "tranquility:state:get",
  STATE_CHANGED: "tranquility:state:changed",
  PROVIDERS_LIST: "tranquility:providers:list",
  MODEL_LOAD: "tranquility:model:load",
  MODEL_UNLOAD: "tranquility:model:unload",
  TTS_SPEAK: "tranquility:tts:speak",
  TTS_CONTROL: "tranquility:tts:control",
  WORKER_REFRESH: "tranquility:worker:refresh",
  OVERLAY_TOGGLE: "tranquility:overlay:toggle",
} as const;
