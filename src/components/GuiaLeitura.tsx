import { useEffect, useRef } from 'react';
import { usePreferencias } from '@/lib/preferencias';

/** Faixa horizontal que acompanha o ponteiro, para não perder a linha lida. */
export default function GuiaLeitura() {
  const { guiaLeitura } = usePreferencias().preferencias;
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!guiaLeitura) return;
    const aoMover = (evento: PointerEvent) => {
      if (ref.current) ref.current.style.top = `${evento.clientY}px`;
    };
    // Na fase de captura: segue o ponteiro mesmo sobre componentes que retêm o evento.
    window.addEventListener('pointermove', aoMover, { passive: true, capture: true });
    return () => window.removeEventListener('pointermove', aoMover, { capture: true });
  }, [guiaLeitura]);

  if (!guiaLeitura) return null;
  return (
    <div
      ref={ref}
      aria-hidden
      data-guia-leitura=""
      className="pointer-events-none fixed inset-x-0 top-1/2 z-[100] h-10 -translate-y-1/2 border-y-2 border-signal bg-signal/10"
    />
  );
}
