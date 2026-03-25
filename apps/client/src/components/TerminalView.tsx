import { useEffect, useRef } from "react";
import { Terminal } from "xterm";
import { FitAddon } from "@xterm/addon-fit";
import type { TerminalState } from "@codex-remote/shared";

interface TerminalViewProps {
  terminal: TerminalState;
  generation: number;
  interactive: boolean;
  onInput: (data: string) => void;
  onResize: (cols: number, rows: number) => void;
}

const RESIZE_DEBOUNCE_MS = 80;
const MOBILE_VIEWPORT_WIDTH = 820;
const VIEWPORT_DELTA_PX = 16;

export function TerminalView({ terminal, generation, interactive, onInput, onResize }: TerminalViewProps) {
  const shellRef = useRef<HTMLElement | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const renderedScrollbackRef = useRef("");
  const generationRef = useRef(generation);
  const inputRef = useRef(onInput);
  const resizeRef = useRef(onResize);
  const terminalStateRef = useRef(terminal);
  const viewportRef = useRef({
    width: 0,
    height: 0,
    compact: false,
  });
  const sentSizeRef = useRef({
    cols: terminal.cols,
    rows: terminal.rows,
  });
  const resizeTimerRef = useRef<number | null>(null);
  const frameRef = useRef<number | null>(null);

  inputRef.current = onInput;
  resizeRef.current = onResize;
  terminalStateRef.current = terminal;

  useEffect(() => {
    if (!hostRef.current || terminalRef.current) return;

    const instance = new Terminal({
      allowTransparency: true,
      convertEol: false,
      cursorBlink: true,
      cursorStyle: "bar",
      disableStdin: !interactive,
      fontFamily: '"Berkeley Mono", "SFMono-Regular", "IBM Plex Mono", ui-monospace, monospace',
      fontSize: 14,
      fontWeight: 400,
      lineHeight: 1.25,
      letterSpacing: 0.1,
      scrollback: 1200,
      theme: {
        background: "#0b0d10",
        foreground: "#e6edf3",
        cursor: "#f6f8fa",
        cursorAccent: "#0b0d10",
        selectionBackground: "rgba(173, 216, 255, 0.22)",
      },
    });

    const fitAddon = new FitAddon();
    instance.loadAddon(fitAddon);
    instance.open(hostRef.current);

    terminalRef.current = instance;
    fitAddonRef.current = fitAddon;

    const disposeInput = instance.onData((data) => {
      if (isTerminalHandshakeResponse(data)) {
        return;
      }

      inputRef.current(data);
    });

    const applyFit = () => {
      const viewport = readViewport(shellRef.current ?? hostRef.current);
      const previousViewport = viewportRef.current;
      const previousCols = instance.cols;
      const previousRows = instance.rows;
      fitAddon.fit();
      const nextCols = clamp(instance.cols, 20, 400);
      const nextRows = clamp(instance.rows, 4, 200);
      const viewportSizeChanged = previousCols !== nextCols || previousRows !== nextRows;
      const widthChanged = hasViewportDelta(previousViewport.width, viewport.width);
      const compact = viewport.width <= MOBILE_VIEWPORT_WIDTH;

      if (viewportSizeChanged && terminalStateRef.current.scrollback) {
        const shouldFollow = isViewportNearBottom(instance);
        renderFullScrollback(instance, terminalStateRef.current.scrollback, shouldFollow);
        renderedScrollbackRef.current = terminalStateRef.current.scrollback;
      }

      viewportRef.current = {
        width: viewport.width,
        height: viewport.height,
        compact,
      };

      const publishCols = nextCols;
      const publishRows = compact ? sentSizeRef.current.rows : nextRows;
      const structuralMobileResize =
        compact && (previousViewport.width === 0 || widthChanged || previousViewport.compact !== compact);

      const shouldPublish = compact
        ? structuralMobileResize && publishCols !== sentSizeRef.current.cols
        : publishCols !== sentSizeRef.current.cols || publishRows !== sentSizeRef.current.rows;

      if (!shouldPublish) {
        return;
      }

      sentSizeRef.current = {
        cols: publishCols,
        rows: publishRows,
      };
      resizeRef.current(publishCols, publishRows);
    };

    const scheduleFit = () => {
      if (resizeTimerRef.current != null) {
        window.clearTimeout(resizeTimerRef.current);
      }

      resizeTimerRef.current = window.setTimeout(() => {
        resizeTimerRef.current = null;
        if (frameRef.current != null) {
          window.cancelAnimationFrame(frameRef.current);
        }
        frameRef.current = window.requestAnimationFrame(() => {
          frameRef.current = null;
          applyFit();
        });
      }, RESIZE_DEBOUNCE_MS);
    };

    const resizeObserver = new ResizeObserver(() => {
      scheduleFit();
    });

    resizeObserver.observe(shellRef.current ?? hostRef.current);
    window.visualViewport?.addEventListener("resize", scheduleFit);
    scheduleFit();

    return () => {
      resizeObserver.disconnect();
      window.visualViewport?.removeEventListener("resize", scheduleFit);
      if (resizeTimerRef.current != null) {
        window.clearTimeout(resizeTimerRef.current);
      }
      if (frameRef.current != null) {
        window.cancelAnimationFrame(frameRef.current);
      }
      disposeInput.dispose();
      instance.dispose();
      terminalRef.current = null;
      fitAddonRef.current = null;
      renderedScrollbackRef.current = "";
    };
  }, []);

  useEffect(() => {
    const instance = terminalRef.current;
    if (!instance) return;
    instance.options.disableStdin = !interactive;
  }, [interactive]);

  useEffect(() => {
    const instance = terminalRef.current;
    if (!instance) return;

    const resetRequired = generation !== generationRef.current;
    let forceFollow = false;
    if (resetRequired) {
      instance.reset();
      renderedScrollbackRef.current = "";
      generationRef.current = generation;
      forceFollow = true;
    }

    const previousScrollback = renderedScrollbackRef.current;
    const requiresFullHydration =
      !previousScrollback || !terminal.scrollback.startsWith(previousScrollback);

    if (requiresFullHydration && previousScrollback) {
      instance.reset();
      renderedScrollbackRef.current = "";
      forceFollow = true;
    }

    const nextChunk = renderedScrollbackRef.current
      ? terminal.scrollback.slice(renderedScrollbackRef.current.length)
      : terminal.scrollback;

    if (!nextChunk) {
      return;
    }

    const shouldFollow = forceFollow || isViewportNearBottom(instance);
    instance.write(nextChunk, () => {
      if (shouldFollow) {
        instance.scrollToBottom();
      }
    });
    renderedScrollbackRef.current = terminal.scrollback;
  }, [generation, terminal.scrollback]);

  return (
    <section ref={shellRef} className="terminal-shell" onClick={() => terminalRef.current?.focus()}>
      <div ref={hostRef} className="terminal-stage" />
    </section>
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function isViewportNearBottom(instance: Terminal): boolean {
  const viewport = instance.element?.querySelector(".xterm-viewport");
  if (!(viewport instanceof HTMLElement)) {
    return true;
  }

  const remaining = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
  return remaining < 36;
}

function renderFullScrollback(instance: Terminal, scrollback: string, shouldFollow: boolean): void {
  instance.reset();
  instance.write(scrollback, () => {
    if (shouldFollow) {
      instance.scrollToBottom();
    }
  });
}

function readViewport(element: HTMLElement | null): { width: number; height: number } {
  const visualViewport = window.visualViewport;
  if (visualViewport) {
    return {
      width: visualViewport.width,
      height: visualViewport.height,
    };
  }

  return {
    width: element?.clientWidth ?? window.innerWidth,
    height: element?.clientHeight ?? window.innerHeight,
  };
}

function hasViewportDelta(previous: number, next: number): boolean {
  if (!previous) {
    return true;
  }

  return Math.abs(previous - next) >= VIEWPORT_DELTA_PX;
}

function isTerminalHandshakeResponse(data: string): boolean {
  return (
    /^\u001b\[\>[0-9;]*c$/.test(data) ||
    /^\u001b\[\?[0-9;]*c$/.test(data) ||
    /^\u001b\[[0-9;]*;[0-9;]*R$/.test(data) ||
    /^\u001b\[[0-9;]*;[0-9;]*t$/.test(data)
  );
}
