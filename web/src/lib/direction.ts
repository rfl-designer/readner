import { useEffect, useState } from "react";
import type { Direction } from "./layout";

/** Mesmo limite do CSS (styles.css, @media max-width: 900px). */
const NARROW = "(max-width: 900px)";

const byScreen = (): Direction =>
  typeof window !== "undefined" && window.matchMedia(NARROW).matches ? "TB" : "LR";

/** true em tela estreita (celular). Acompanha a mudança de tamanho, por exemplo ao girar o celular. */
export function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => byScreen() === "TB");
  useEffect(() => {
    const mq = window.matchMedia(NARROW);
    const onChange = () => setNarrow(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return narrow;
}

/**
 * Direção do grafo. Em tela estreita (celular), de cima para baixo; em tela larga, da esquerda para a direita.
 * A direção segue a tela (por exemplo, ao girar o celular) até o usuário escolher uma direção no botão.
 */
export function useGraphDirection(): { value: Direction; set: (d: Direction) => void } {
  const [auto, setAuto] = useState<Direction>(byScreen);
  const [chosen, setChosen] = useState<Direction | null>(null);

  useEffect(() => {
    const mq = window.matchMedia(NARROW);
    const onChange = () => setAuto(mq.matches ? "TB" : "LR");
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  return { value: chosen ?? auto, set: setChosen };
}
