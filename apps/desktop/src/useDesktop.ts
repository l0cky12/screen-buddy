import { useEffect, useState } from "react";
import { onDesktop, type Desktop } from "./native";

const initial: Desktop = {
  provider: "demo",
  savedKeys: [],
  keysPersist: true,
  shortcut: true,
  pill: true,
  marks: false,
};

export function useDesktop(): Desktop {
  const [desktop, setDesktop] = useState(initial);
  useEffect(() => onDesktop(setDesktop), []);
  return desktop;
}
