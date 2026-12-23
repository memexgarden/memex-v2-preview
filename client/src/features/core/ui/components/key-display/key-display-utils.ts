type Sorensen = (typeof import("@sofie-automation/sorensen"))["default"];

const loadSorensen = async (): Promise<Sorensen> =>
  (await import("@sofie-automation/sorensen")).default;

export async function getKeyDisplayString(keyCode: string): Promise<string> {
  const isMac = isMacLike();
  const specialKeyMappings: Record<string, string> = {
    Space: "Space",
    space: "Space",
    AnyEnter: "Enter",
    Enter: "Enter",
    NumpadEnter: "Enter",
    enter: "Enter",
    Tab: "Tab",
    tab: "Tab",
    Escape: "Esc",
    esc: "Esc",
    escape: "Esc",
    Backspace: "⌫",
    backspace: "⌫",
    Delete: "⌦",
    delete: "⌦",
    ArrowUp: "↑",
    ArrowDown: "↓",
    ArrowLeft: "←",
    ArrowRight: "→",
    up: "↑",
    down: "↓",
    left: "←",
    right: "→",
    Shift: "⇧",
    ShiftLeft: "⇧",
    ShiftRight: "⇧",
    shift: "⇧",
    Control: "Ctrl",
    ControlLeft: "Ctrl",
    ControlRight: "Ctrl",
    Ctrl: "Ctrl",
    control: "Ctrl",
    ctrl: "Ctrl",
    Alt: isMac ? "⌥" : "Alt",
    AltLeft: isMac ? "⌥" : "Alt",
    AltRight: isMac ? "⌥" : "Alt",
    alt: isMac ? "⌥" : "Alt",
    Option: isMac ? "⌥" : "Alt",
    option: isMac ? "⌥" : "Alt",
    Meta: isMac ? "⌘" : "Win",
    MetaLeft: isMac ? "⌘" : "Win",
    MetaRight: isMac ? "⌘" : "Win",
    meta: isMac ? "⌘" : "Win",
    Command: isMac ? "⌘" : "Win",
    command: isMac ? "⌘" : "Win",
    cmd: isMac ? "⌘" : "Win",
    OSLeft: isMac ? "⌘" : "Win",
    OSRight: isMac ? "⌘" : "Win",
    Windows: "Win",
    windows: "Win",
    Accel: isMac ? "⌘" : "Ctrl",
    accel: isMac ? "⌘" : "Ctrl",
  };

  if (specialKeyMappings[keyCode]) {
    return specialKeyMappings[keyCode];
  }

  if (keyCode.startsWith("Key")) {
    const letter = keyCode.substring(3);
    try {
      const sorensen = await loadSorensen();
      const displayValue = sorensen.getCodeForKey(keyCode);
      return displayValue || letter;
    } catch {
      return letter;
    }
  }

  if (keyCode.startsWith("Digit")) {
    return keyCode.substring(5);
  }

  if (keyCode.startsWith("F") && keyCode.length <= 3) {
    return keyCode;
  }

  if (keyCode.length === 1 && /^[a-z]$/i.test(keyCode)) {
    return keyCode.toUpperCase();
  }

  return keyCode;
}

function isMacLike(): boolean {
  return (
    typeof navigator !== "undefined" &&
    /Mac|iPhone|iPad|iPod/.test(navigator.platform)
  );
}
