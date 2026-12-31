"use client";

import { useEffect, type RefObject } from "react";
import { startsAtEdge, swipeStep, isTremor, type Point } from "@/lib/swipe";

/** Lo único que se queda con el dedo: mover un mapa, firmar o dibujar y arrastrar un control deslizante. */
const OWN_GESTURE = "canvas, input[type=range], [role=slider], .leaflet-container";
const FIELD = "input, textarea, [contenteditable]";
/** Dejar el dedo quieto sobre un campo mueve el cursor o selecciona texto. */
const LONG_PRESS = 400;
const WINDOWS = "dialog[open], [role=dialog], [role=alertdialog], [role=menu], [role=listbox]";

const selectedText = () => window.getSelection()?.toString() ?? "";
const isVisible = (el: Element) => el.getClientRects().length > 0 && !el.closest("[inert]");

/** Si ese movimiento ya sirve para otra cosa. Una tabla ancha solo lo usa mientras le quede algo a la izquierda. */
function usesHorizontal(target: Element): boolean {
  if (target.closest(OWN_GESTURE)) return true;
  for (let el: Element | null = target; el && el !== document.body; el = el.parentElement) {
    const { overflowX, touchAction } = getComputedStyle(el);
    if (touchAction === "none") return true;
    if ((overflowX === "auto" || overflowX === "scroll") && el.scrollLeft > 1) return true;
  }
  return false;
}

/**
 * Abre el menú al deslizar un dedo de izquierda a derecha por cualquier parte de la pantalla: equivale a
 * tocar su botón. Solo observa el toque, así que ni el desplazamiento ni lo escrito en un campo cambian.
 * Si el botón no se ve (computadora) o hay una ventana abierta, no hace nada.
 */
export function useSwipeToOpen(button: RefObject<HTMLButtonElement | null>) {
  useEffect(() => {
    let start: (Point & { time: number; inField: boolean; moved: boolean; selection: string }) | null = null;

    const onStart = (event: TouchEvent) => {
      start = null;
      const touch = event.touches[0];
      const target = event.target;
      if (event.touches.length !== 1 || !touch || !(target instanceof Element)) return;
      if (!button.current || !isVisible(button.current)) return;
      // Con la pantalla ampliada, primero se recorre hasta su lado izquierdo.
      if (startsAtEdge(touch.clientX) || (window.visualViewport?.offsetLeft ?? 0) > 1) return;
      if ([...document.querySelectorAll(WINDOWS)].some(isVisible) || usesHorizontal(target)) return;
      start = {
        x: touch.clientX,
        y: touch.clientY,
        time: event.timeStamp,
        inField: target.closest(FIELD) !== null,
        moved: false,
        selection: selectedText(),
      };
    };
    const onMove = (event: TouchEvent) => {
      // Al levantar el dedo llega aquí también su último punto: un gesto rápido puede no avisar de los anteriores.
      const touch = event.changedTouches[0];
      if (!start || !touch) return;
      // Chrome puede entregar tarde el último punto del gesto anterior: no es de este.
      if (event.timeStamp < start.time) return;
      const step = swipeStep(start, { x: touch.clientX, y: touch.clientY });
      if (!start.moved && !isTremor(start, { x: touch.clientX, y: touch.clientY })) {
        start.moved = true;
        if (start.inField && event.timeStamp - start.time > LONG_PRESS) start = null;
      }
      if (!start || step === "wait") return;
      const selecting = selectedText() !== start.selection;
      start = null;
      if (step === "open" && !selecting) button.current?.click();
    };
    const onEnd = (event: TouchEvent) => {
      onMove(event);
      start = null;
    };
    const onCancel = () => {
      start = null;
    };

    // En pantallas táctiles, Chrome usa el mismo movimiento para volver a la página anterior: aquí abre el menú.
    const root = document.documentElement;
    const previous = root.style.overscrollBehaviorX;
    if (window.matchMedia("(pointer: coarse)").matches) root.style.overscrollBehaviorX = "none";

    const options = { passive: true } as const;
    document.addEventListener("touchstart", onStart, options);
    document.addEventListener("touchmove", onMove, options);
    document.addEventListener("touchend", onEnd, options);
    document.addEventListener("touchcancel", onCancel, options);
    return () => {
      root.style.overscrollBehaviorX = previous;
      document.removeEventListener("touchstart", onStart);
      document.removeEventListener("touchmove", onMove);
      document.removeEventListener("touchend", onEnd);
      document.removeEventListener("touchcancel", onCancel);
    };
  }, [button]);
}
