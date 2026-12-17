import { useEffect, useMemo, useRef, useState } from 'react';
import cytoscape, { type Core, type ElementDefinition, type LayoutOptions, type StylesheetJson } from 'cytoscape';
import fcose from 'cytoscape-fcose';
import { Camera, Crosshair, Search } from 'lucide-react';
import type { ArestaGrafo, GrafoSNA, NoGrafo, TipoRede } from '@/types';
import { COR_POR_TIPO } from '@/lib/constantes';
import { movimentoReduzido } from '@/lib/motion';
import { usePerfis } from '@/lib/perfis';
import { useCoresGrafico, type CoresGrafico } from '@/lib/preferencias';
import { BaixarGrafico } from './MenuBaixar';

cytoscape.use(fcose);

interface NetworkGraphProps {
  grafo: GrafoSNA | null;
  tipo: TipoRede;
  onMudarTipo: (tipo: TipoRede) => void;
  topN: number;
  onMudarTopN: (topN: number) => void;
}

const TIPOS = [
  { chave: 'Pessoa', nome: 'Pessoas', cor: COR_POR_TIPO.Pessoa },
  { chave: 'Organização', nome: 'Organizações', cor: COR_POR_TIPO['Organização'] },
  { chave: 'Local', nome: 'Locais', cor: COR_POR_TIPO.Local },
  { chave: 'Empresa', nome: 'Empresas', cor: COR_POR_TIPO.Empresa },
];

/** Quadro com os detalhes do nó ou da conexão sob o cursor. */
const CARTAO =
  'pointer-events-none absolute bottom-4 right-4 z-10 w-64 border border-line bg-elevated/95 p-4 text-xs text-muted';

/** Diâmetro do nó em pixels, proporcional à raiz das citações (área ∝ valor). */
function escalaDeTamanho(nos: NoGrafo[], minimo: number, maximo: number) {
  const raizes = nos.map((n) => Math.sqrt(n.valor));
  const menor = Math.min(...raizes);
  const faixa = Math.max(...raizes) - menor || 1;
  return (no: NoGrafo) => minimo + ((Math.sqrt(no.valor) - menor) / faixa) * (maximo - minimo);
}

/**
 * Força da associação entre dois nós, de 0 a 1 (cosseno de Salton): notícias em
 * comum sobre a raiz do produto das citações. Com o peso bruto, os atores muito
 * citados puxariam todos os outros para um bloco só.
 */
function medidorDeAfinidade(nos: NoGrafo[]) {
  const valor = new Map(nos.map((n) => [n.id, n.valor]));
  return (a: ArestaGrafo) => a.peso / Math.sqrt((valor.get(a.origem) ?? 1) * (valor.get(a.destino) ?? 1));
}

type Arranjo = 'forcas' | 'grupos' | 'concentrico';

function montarElementos({ nos, arestas }: GrafoSNA, arranjo: Arranjo): ElementDefinition[] {
  if (nos.length === 0) return [];
  const diametro = escalaDeTamanho(nos, 10, nos.length > 200 ? 44 : 60);
  const afinidade = medidorDeAfinidade(nos);
  const nomeDoGrupo = new Map(TIPOS.map((g) => [g.chave, g.nome]));
  const maiorPeso = arestas.reduce((m, a) => Math.max(m, a.peso), 1);
  const tipos = arranjo === 'grupos' ? [...new Set(nos.map((n) => n.tipo))] : [];
  return [
    ...tipos.map((t) => ({ data: { id: `grupo:${t}`, label: nomeDoGrupo.get(t) ?? t, tipo: t }, classes: 'grupo' })),
    ...nos.map((no) => ({
      data: {
        id: no.id,
        label: no.label,
        tipo: no.tipo,
        grau: no.grau,
        diametro: diametro(no),
        fonte: 9 + diametro(no) / 5,
        cor: COR_POR_TIPO[no.tipo] ?? COR_POR_TIPO.Desconhecido,
        parent: arranjo === 'grupos' ? `grupo:${no.tipo}` : undefined,
      },
      classes: 'no',
    })),
    ...arestas.map((a, i) => ({
      data: {
        id: `e${i}`,
        source: a.origem,
        target: a.destino,
        peso: a.peso,
        afinidade: afinidade(a),
        espessura: 0.5 + 5 * (a.peso / maiorPeso),
      },
    })),
  ];
}

const estilos = (c: CoresGrafico): StylesheetJson => [
  {
    selector: 'node.no',
    style: {
      width: 'data(diametro)',
      height: 'data(diametro)',
      'background-color': 'data(cor)',
      'border-width': 1.5,
      'border-color': c.surface,
      label: 'data(label)',
      color: c.ink,
      'font-family': c.fonte,
      'font-size': (n: cytoscape.NodeSingular) => (n.data('fonte') as number) * c.escala,
      'font-weight': 600,
      'text-valign': 'bottom',
      'text-margin-y': 4,
      'text-outline-color': c.surface,
      'text-outline-width': 2,
      // Rótulos dos nós menores só aparecem ao aproximar.
      'min-zoomed-font-size': 7 * window.devicePixelRatio,
    },
  },
  {
    selector: 'node.grupo',
    style: {
      'background-color': c.signal,
      'background-opacity': 0.05,
      'border-width': 1,
      'border-color': c.line,
      shape: 'round-rectangle',
      padding: '24px',
      label: 'data(label)',
      color: c.muted,
      'font-family': c.fonteMono,
      'font-size': 22,
      'text-valign': 'top',
      'text-margin-y': -6,
    },
  },
  {
    selector: 'edge',
    style: { 'curve-style': 'haystack', width: 'data(espessura)', 'line-color': c.faint, opacity: 0.28 },
  },
  { selector: '.apagado', style: { opacity: 0.08 } },
  { selector: 'edge.realce', style: { 'line-color': c.signal, opacity: 0.8 } },
  { selector: 'node.realce', style: { 'border-color': c.signal, 'border-width': 3, 'z-index': 10 } },
  { selector: '.oculto', style: { display: 'none' } },
];

function opcoesDeLayout(arranjo: Arranjo): LayoutOptions {
  if (arranjo === 'concentrico') {
    return {
      name: 'concentric',
      concentric: (no) => no.data('grau') as number,
      levelWidth: (nos) => Math.max(1, nos.max((n) => n.data('grau') as number).value / 6),
      minNodeSpacing: 22,
      animate: false,
      padding: 30,
    };
  }
  // Nos grupos, as caixas já separam os nós: basta uma repulsão menor.
  const compacto = arranjo === 'grupos';
  return {
    name: 'fcose',
    quality: 'proof',
    animate: false,
    padding: 30,
    nodeSeparation: 100,
    nodeDimensionsIncludeLabels: true,
    nodeRepulsion: () => (compacto ? 6000 : 30000),
    // Quanto mais forte a associação, mais perto e mais firme a ligação.
    idealEdgeLength: (e: cytoscape.EdgeSingular) =>
      45 + (compacto ? 75 : 225) * (1 - (e.data('afinidade') as number)),
    edgeElasticity: (e: cytoscape.EdgeSingular) => 0.25 * (e.data('afinidade') as number),
    gravity: compacto ? 0.4 : 0.2,
    gravityCompound: 2,
    gravityRangeCompound: 0.5,
  } as LayoutOptions;
}

/** Zoom e posição que encaixam a rede na área livre, sem passar por baixo do painel flutuante. */
function enquadramento(cy: Core) {
  const margem = 30;
  // Painel: 16px de recuo + 240px de largura (`sm:left-4 sm:w-60`).
  const esquerda = window.matchMedia('(min-width: 640px)').matches ? 256 : 0;
  const caixa = cy.elements().boundingBox();
  const largura = cy.width() - esquerda;
  const zoom = Math.min((largura - 2 * margem) / caixa.w, (cy.height() - 2 * margem) / caixa.h, 2);
  return {
    zoom,
    pan: {
      x: esquerda + largura / 2 - (zoom * (caixa.x1 + caixa.x2)) / 2,
      y: cy.height() / 2 - (zoom * (caixa.y1 + caixa.y2)) / 2,
    },
  };
}

function Segmentado<T extends string>({
  rotulo,
  opcoes,
  valor,
  onMudar,
}: {
  rotulo: string;
  opcoes: ReadonlyArray<readonly [T, string]>;
  valor: T;
  onMudar: (valor: T) => void;
}) {
  return (
    <div className="segmentado" role="group" aria-label={rotulo}>
      {opcoes.map(([v, texto]) => (
        <button key={v} type="button" aria-pressed={valor === v} onClick={() => onMudar(v)}>
          {texto}
        </button>
      ))}
    </div>
  );
}

export default function NetworkGraph({ grafo, tipo, onMudarTipo, topN, onMudarTopN }: NetworkGraphProps) {
  const { abrirAtor, abrirTema, idDoAtor } = usePerfis();
  const cores = useCoresGrafico();
  const coresRef = useRef(cores);
  coresRef.current = cores;
  const containerRef = useRef<HTMLDivElement>(null);
  const cyRef = useRef<Core | null>(null);
  // Clique no nó abre o perfil (ator ou tema). Ref: trocar o callback não recria a rede.
  const abrirNo = useRef<(id: string) => void>(() => {});
  abrirNo.current = (id) => {
    if (tipo === 'palavras-chave') return abrirTema(id);
    const idAtor = idDoAtor(id);
    if (idAtor !== undefined) abrirAtor(idAtor);
  };

  const [minimo, setMinimo] = useState(2);
  const [busca, setBusca] = useState('');
  const [foco, setFoco] = useState<NoGrafo | ArestaGrafo | null>(null);
  const [ocultos, setOcultos] = useState<Set<string>>(new Set());
  const [escolha, setEscolha] = useState<Arranjo>('forcas');
  // Palavras-chave têm um tipo só: agrupar não diria nada.
  const arranjo: Arranjo = tipo !== 'atores' && escolha === 'grupos' ? 'forcas' : escolha;
  const legenda = tipo === 'atores' ? TIPOS : [];

  // Descarta as conexões fracas e os nós que ficam soltos sem elas.
  const recorte = useMemo<GrafoSNA>(() => {
    if (!grafo) return { nos: [], arestas: [] };
    const arestas = grafo.arestas.filter((a) => a.peso >= minimo);
    const ligados = new Set(arestas.flatMap((a) => [a.origem, a.destino]));
    return { nos: grafo.nos.filter((n) => ligados.has(n.id)), arestas };
  }, [grafo, minimo]);
  const soltos = (grafo?.nos.length ?? 0) - recorte.nos.length;

  const elementos = useMemo(() => montarElementos(recorte, arranjo), [recorte, arranjo]);

  const resumo = useMemo(() => {
    const principais = [...recorte.nos].sort((a, b) => b.grau - a.grau).slice(0, 5);
    return (
      `Grafo de coocorrência com ${recorte.nos.length} nós e ${recorte.arestas.length} conexões. ` +
      `Mais conectados: ${principais.map((n) => `${n.label} (${n.grau} conexões)`).join(', ')}.` +
      (tipo === 'atores' ? ' A tabela de atores abaixo traz todos os dados em formato navegável.' : '')
    );
  }, [recorte, tipo]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || elementos.length === 0) return;
    setOcultos(new Set());
    const porId = new Map(recorte.nos.map((n) => [n.id, n]));

    const cy = cytoscape({
      container,
      elements: elementos,
      style: estilos(coresRef.current),
      layout: opcoesDeLayout(arranjo),
      minZoom: 0.1,
      maxZoom: 6,
      boxSelectionEnabled: false,
    });
    cy.viewport(enquadramento(cy));
    cyRef.current = cy;

    cy.on('mouseover', 'node.no', ({ target }) => {
      const vizinhanca = target.closedNeighborhood();
      cy.batch(() => {
        cy.elements().not(vizinhanca).not('.grupo').addClass('apagado');
        vizinhanca.edges().addClass('realce');
        target.addClass('realce');
      });
      container.style.cursor = 'pointer';
      setFoco(porId.get(target.id()) ?? null);
    });
    cy.on('mouseout', 'node.no', () => {
      cy.batch(() => cy.elements().removeClass('apagado realce'));
      container.style.cursor = '';
      setFoco(null);
    });
    cy.on('mouseover', 'edge', ({ target }) => {
      target.addClass('realce');
      setFoco({ origem: target.source().id(), destino: target.target().id(), peso: target.data('peso') });
    });
    cy.on('mouseout', 'edge', ({ target }) => {
      target.removeClass('realce');
      setFoco(null);
    });
    cy.on('tap', 'node.no', ({ target }) => abrirNo.current(target.id()));

    return () => {
      cy.destroy();
      cyRef.current = null;
      setFoco(null);
    };
  }, [elementos, arranjo, recorte]);

  useEffect(() => {
    cyRef.current?.style(estilos(cores));
  }, [cores]);

  const alternarGrupo = (chave: string) => {
    const proximos = new Set(ocultos);
    if (!proximos.delete(chave)) proximos.add(chave);
    setOcultos(proximos);
    cyRef.current?.nodes().forEach((n) => void n.toggleClass('oculto', proximos.has(n.data('tipo') as string)));
  };

  const buscar = (valor: string) => {
    setBusca(valor);
    const cy = cyRef.current;
    const alvo = valor.trim().toLowerCase();
    if (!cy || alvo.length < 2) return;
    const achado = recorte.nos.find((n) => n.label.toLowerCase().includes(alvo));
    if (achado) cy.animate({ center: { eles: cy.getElementById(achado.id) }, zoom: 1.6 }, { duration: movimentoReduzido() ? 0 : 700 });
  };

  const centralizar = () => {
    const cy = cyRef.current;
    cy?.animate(enquadramento(cy), { duration: movimentoReduzido() ? 0 : 600 });
  };

  return (
    <section className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-2.5">
        <h2 className="rotulo">
          <span className="text-signal">A</span> · Grafo de coocorrência
        </h2>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <Segmentado<Arranjo>
            rotulo="Arranjo dos nós"
            opcoes={[
              ['forcas', 'Forças'],
              ...(tipo === 'atores' ? ([['grupos', 'Grupos']] as const) : []),
              ['concentrico', 'Concêntrico'],
            ]}
            valor={arranjo}
            onMudar={setEscolha}
          />
          <Segmentado
            rotulo="Conteúdo da rede"
            opcoes={[
              ['atores', 'Atores'],
              ['palavras-chave', 'Palavras-chave'],
            ]}
            valor={tipo}
            onMudar={onMudarTipo}
          />
          <label className="flex items-center gap-3" title="Notícias em comum necessárias para ligar dois nós">
            <span className="rotulo whitespace-nowrap">
              Em comum ≥ <span className="text-ink">{minimo}</span>
            </span>
            <input
              type="range"
              min={1}
              max={10}
              value={minimo}
              onChange={(e) => setMinimo(Number(e.target.value))}
              className="w-24 cursor-pointer accent-[rgb(var(--signal))]"
            />
          </label>
          <label className="flex items-center gap-3">
            <span className="rotulo whitespace-nowrap">
              Nós <span className="text-ink">{topN}</span>
            </span>
            <input
              type="range"
              min={10}
              max={600}
              step={10}
              value={topN}
              onChange={(e) => onMudarTopN(Number(e.target.value))}
              className="w-32 cursor-pointer accent-[rgb(var(--signal))]"
            />
          </label>
        </div>
      </div>

      <div className="relative">
        {/* No celular o painel fica acima do grafo; em telas maiores, flutua sobre ele. */}
        <div className="border-b border-line bg-elevated/90 p-4 sm:absolute sm:left-4 sm:top-4 sm:z-10 sm:w-60 sm:border sm:shadow-[0_24px_60px_-24px_rgb(0_0_0/0.5)] sm:backdrop-blur-xl">
          <p className="rotulo mb-3 border-b border-line pb-2">Painel de controle</p>
          {legenda.length > 0 && (
            <div className="mb-3 space-y-0.5">
              {legenda.map(({ chave, nome, cor }) => {
                const oculto = ocultos.has(chave);
                return (
                  <button
                    key={chave}
                    type="button"
                    aria-pressed={!oculto}
                    onClick={() => alternarGrupo(chave)}
                    title={`${oculto ? 'Exibir' : 'Ocultar'} ${nome}`}
                    className={`flex w-full items-center gap-2 rounded-sm px-1.5 py-1 text-left text-xs transition hover:bg-signal/5 ${
                      oculto ? 'text-faint line-through' : 'font-medium text-ink'
                    }`}
                  >
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: cor, opacity: oculto ? 0.3 : 1 }}
                    />
                    <span className="truncate">{nome}</span>
                  </button>
                );
              })}
            </div>
          )}

          <div className="relative">
            <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
            <input
              type="search"
              value={busca}
              onChange={(e) => buscar(e.target.value)}
              placeholder="Buscar nó…"
              aria-label="Buscar nó"
              className="campo py-1.5 pl-8 text-xs"
            />
          </div>
          <button type="button" onClick={centralizar} className="botao-secundario mt-2 w-full py-1.5 text-xs">
            <Crosshair size={13} /> Centralizar
          </button>
          <BaixarGrafico
            alvo={containerRef}
            nome={`rede-coqueiros-${tipo}`}
            titulo={`Rede de coocorrência — ${tipo === 'atores' ? 'atores' : 'palavras-chave'} (${recorte.nos.length} nós)`}
            legenda={legenda.filter((g) => !ocultos.has(g.chave)).map(({ nome, cor }) => ({ nome, cor }))}
            className="botao-primario mt-1.5 w-full py-1.5 text-xs"
            conteudo={
              <>
                <Camera size={13} aria-hidden /> Salvar imagem
              </>
            }
          />
          <p className="mt-3 text-[0.6875rem] leading-relaxed text-faint">
            Passe o cursor para isolar a vizinhança, clique para abrir o perfil e arraste para reposicionar.
          </p>
        </div>

        <div className="relative isolate h-[480px] w-full sm:h-[640px]">
          {/* O canvas é invisível a leitores de tela: um resumo textual o substitui. */}
          <div ref={containerRef} className="h-full w-full" role="img" aria-label={resumo} />
          {recorte.nos.length === 0 && (
            <p className="vazio absolute inset-x-0 top-1/3">
              {grafo?.nos.length
                ? 'Nenhuma conexão com esse mínimo de notícias em comum.'
                : 'Não há dados suficientes para renderizar este grafo no recorte atual.'}
            </p>
          )}
        </div>

        {foco && 'peso' in foco && (
          <p className={CARTAO}>
            <span className="block text-sm font-semibold text-ink">
              {foco.origem} ↔ {foco.destino}
            </span>
            {foco.peso} {foco.peso === 1 ? 'notícia' : 'notícias'} em comum
          </p>
        )}
        {foco && 'label' in foco && (
          <div className={CARTAO}>
            <p className="text-sm font-semibold text-ink">{foco.label}</p>
            {foco.descricao && <p className="mt-1">{foco.descricao}</p>}
            <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-4 gap-y-0.5 [&>dd]:text-right [&>dd]:font-mono [&>dd]:text-ink">
              <dt>{tipo === 'atores' ? 'Citações' : 'Notícias'}</dt>
              <dd>{foco.valor}</dd>
              <dt>Grau (top {grafo?.nos.length})</dt>
              <dd>{foco.grau}</dd>
              <dt>Betweenness (ponte)</dt>
              <dd>{foco.betweenness}</dd>
              <dt>Closeness (proximidade)</dt>
              <dd>{foco.closeness}</dd>
            </dl>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-line px-5 py-2.5 text-xs text-muted">
        <span className="rotulo">
          <span className="text-ink">{recorte.nos.length}</span> nós
        </span>
        <span className="rotulo">
          <span className="text-ink">{recorte.arestas.length}</span> conexões
        </span>
        <span className="text-faint">
          Conexão = ao menos {minimo} {minimo === 1 ? 'notícia' : 'notícias'} em comum.
          {soltos > 0 && ` ${soltos} ${soltos === 1 ? 'nó sem conexão foi omitido' : 'nós sem conexão foram omitidos'}.`}
        </span>
      </div>
    </section>
  );
}
