export const TUTOR_CHAT_ENABLED_STORAGE_KEY = "singsong-e:tutor-chat-enabled";
export const TUTOR_CHAT_ENABLED_EVENT = "singsong-e:tutor-chat-enabled";
const LEGACY_TUTOR_CHAT_ENABLED_STORAGE_KEY = "singsong:tutor-chat-enabled";
const LEGACY_TUTOR_CHAT_ENABLED_EVENT = "singsong:tutor-chat-enabled";

export function readTutorChatEnabled() {
  if (typeof window === "undefined") return true;

  const stored =
    window.localStorage.getItem(TUTOR_CHAT_ENABLED_STORAGE_KEY) ??
    window.localStorage.getItem(LEGACY_TUTOR_CHAT_ENABLED_STORAGE_KEY);
  if (stored === "0") return false;
  return true;
}

export function setTutorChatEnabled(enabled: boolean) {
  if (typeof window === "undefined") return;

  window.localStorage.setItem(TUTOR_CHAT_ENABLED_STORAGE_KEY, enabled ? "1" : "0");
  window.localStorage.setItem(LEGACY_TUTOR_CHAT_ENABLED_STORAGE_KEY, enabled ? "1" : "0");
  window.dispatchEvent(
    new CustomEvent(TUTOR_CHAT_ENABLED_EVENT, {
      detail: { enabled },
    })
  );
  window.dispatchEvent(
    new CustomEvent(LEGACY_TUTOR_CHAT_ENABLED_EVENT, {
      detail: { enabled },
    })
  );
}