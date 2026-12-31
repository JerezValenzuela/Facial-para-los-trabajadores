"use client";

import { useEffect, type RefObject } from "react";
import { startsAtEdge, swipeStep, isTremor, type Direction, type Point } from "@/lib/swipe";

/** Lo único que se queda con el dedo: mover un mapa, firmar o dibujar y arrastrar un control deslizante. */
const OWN_GESTURE = "canvas, input[type=range], [role=slider], .leaflet-container";
const FIELD = "input, textarea, [contenteditable]";
/** Dejar el dedo quieto sobre un campo mueve el cursor o selecciona texto. */
const LONG_PRESS = 400;
const WINDOWS = "dialog[open], [role=dialog], [role=alertdialog], [role=menu], [role=listbox]";

const selectedText = () => window.getSelection()?.toString() ?? "";
const isVisible = (el: Element) => el.getClientRects().length > 0 && !el.closest("[inert]");

/** Si ese movimiento ya sirve para otra cosa. Una tabla ancha solo lo usa mientras le quede algo hacia ese lado. */
function usesHorizontal(target: Element, direction: Direction): boolean {
  if (target.closest(OWN_GESTURE)) return true;
  for (let el: Element | null = target; el && el !== document.body; el = el.parentElement) {
    const { overflowX, touchAction } = getComputedStyle(el);
    if (touchAction === "none") return true;
    const left = direction === "right" ? el.scrollLeft : el.scrollWidth - el.clientWidth - el.scrollLeft;
    if ((overflowX === "auto" || overflowX === "scroll") && left > 1) return true;
  }
  return false;
}

/** Con la pantalla ampliada, el dedo primero la recorre hasta ese lado. */
function isZoomedAway(direction: Direction): boolean {
  const view = window.visualViewport;
  if (!view) return false;
  if (direction === "right") return view.offsetLeft > 1;
  return document.documentElement.clientWidth - view.width - view.offsetLeft > 1;
}

/**
 * Deslizar un dedo por cualquier parte de la pantalla abre el menú (de izquierda a derecha) o lo cierra
 * (de derecha a izquierda, también sobre el fondo oscuro): equivale a tocar su botón. Solo observa el toque, así que ni el desplazamiento ni lo escrito en un campo cambian.
 * Si el botón no se ve (computadora) o hay otra ventana abierta, no hace nada.
 */
export function useSwipeMenu(
  openButton: RefObject<HTMLButtonElement | null>,
  menu: RefObject<HTMLElement | null>,
  closeButton: RefObject<HTMLButtonElement | null>,
) {
  useEffect(() => {
    let start:
      | (Point & { time: number; direction: Direction; inField: boolean; moved: boolean; selection: string })
      | null = null;

    const onStart = (event: TouchEvent) => {
      start = null;
      const touch = event.touches[0];
      const target = event.target;
      if (event.touches.length !== 1 || !touch || !(target instanceof Element)) return;
      const windows = [...document.querySelectorAll(WINDOWS)].filter(isVisible);
      const direction = windows.length === 0 ? "right" : "left";
      if (direction === "right") {
        if (!openButton.current || !isVisible(openButton.current) || startsAtEdge(touch.clientX)) return;
      } else if (windows.length > 1 || windows[0] !== menu.current) return;
      if (isZoomedAway(direction) || usesHorizontal(target, direction)) return;
      start = {
        x: touch.clientX,
        y: touch.clientY,
        time: event.timeStamp,
        direction,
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
      const step = swipeStep(start, { x: touch.clientX, y: touch.clientY }, start.direction);
      if (!start.moved && !isTremor(start, { x: touch.clientX, y: touch.clientY })) {
        start.moved = true;
        if (start.inField && event.timeStamp - start.time > LONG_PRESS) start = null;
      }
      if (!start || step === "wait") return;
      const selecting = selectedText() !== start.selection;
      const button = start.direction === "right" ? openButton : closeButton;
      start = null;
      if (step === "swipe" && !selecting) button.current?.click();
    };
    const onEnd = (event: TouchEvent) => {
      onMove(event);
      start = null;
    };
    const onCancel = () => {
      start = null;
    };

    // En pantallas táctiles, Chrome usa el mismo movimiento para cambiar de página: aquí mueve el menú.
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
  }, [openButton, menu, closeButton]);
}
