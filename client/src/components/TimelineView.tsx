import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Activity, SprintInfo, SprintSettings, TimelineWindow, WorklogEntry } from '../types.js';
import { computeStatusSummaries } from '../indicators/computeIndicators.js';
import { describeBugLabel } from '../bugLabels.js';
import { addDays, isBusinessDay } from '../businessDays.js';
import { computeTimeline } from '../compute/timeline.js';
import {
  groupSprintsByType,
  computeGroupClickFilter,
  countGroupChecked,
  SPRINT_GROUP_LABELS,
  type SprintGroupType,
} from '../sprintGrouping.js';
import SprintSettingsPopup from './SprintSettingsPopup.js';
import StatusHistoryModal from './StatusHistoryModal.js';
import { PersonAvatar, AvatarStack } from './PersonAvatar.js';
import WorklogModal from './WorklogModal.js';

const MIN_COLUMN_WIDTH = 28;
const MAX_COLUMN_WIDTH = 96;
const LABEL_COL_WIDTH = 500;
// Implementação e Teste ficam em faixas separadas dentro da linha da atividade, para dar pra ver
// apontamentos em paralelo (ex.: bug corrigido enquanto o teste já está rolando) sem uma barra
// tampar a outra.
const PHASE_BAND_HEIGHT = 22;
const PHASE_BAND_GAP = 2;
const BARS_ROW_HEIGHT = PHASE_BAND_HEIGHT * 2 + PHASE_BAND_GAP;
const IMPL_BAND_TOP = 0;
const TEST_BAND_TOP = PHASE_BAND_HEIGHT + PHASE_BAND_GAP;
// Espaço em branco reservado após o último dia real, para garantir que dê para rolar até o
// início do mês atual mesmo quando ele estiver perto do fim do período (poucos dias futuros).
const RIGHT_SCROLL_BUFFER = 3200;
// Altura de cada badge de deadline empilhado embaixo do dia no cabeçalho (ex.: "ddl imp", "ddl qa").
const DEADLINE_BADGE_ROW_HEIGHT = 13;

const MONTH_ABBREV = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

// Preferência pessoal de exibição (não é config de equipe) — persiste no navegador, igual ao tema
// em App.tsx. Vem ligada por padrão; só lê "false" explícito do localStorage pra desligar.
const SHOW_DEADLINES_STORAGE_KEY = 'showDeadlines';

function getInitialDeadlinesActive(): boolean {
  return localStorage.getItem(SHOW_DEADLINES_STORAGE_KEY) !== 'false';
}

export default function TimelineView({
  activities,
  sprints,
  today,
  hoursPerDay,
  hoursPerPfBySprintId,
  sprintFilter,
  onSprintClick,
  dashDelayBar,
  sprintSettingsById,
  onSprintSettingsSaved,
  onGroupSelectionChange,
  onGroupClick,
  currentUserDisplayName,
  avatarUrlByPerson,
  developerRoles,
}: {
  activities: Activity[];
  sprints: SprintInfo[];
  today: string;
  hoursPerDay: number;
  /** Horas/PF efetivas por sprint (config da sprint, com fallback pro padrão da vertical) — usado
   * pra projetar a janela de Implementação da próxima atividade ainda não iniciada de cada dev. */
  hoursPerPfBySprintId: Record<string, number>;
  sprintFilter: string[];
  onSprintClick: (id: string, shiftKey: boolean) => void;
  dashDelayBar: boolean;
  /** Nome de exibição do usuário autenticado no Jira, pro botão "Minhas tarefas" — null desabilita o
   * botão (não foi possível descobrir quem é o usuário atual). */
  currentUserDisplayName: string | null;
  /** URL do avatar de cada pessoa — ver `BoardDataResponse.avatarUrlByPerson`. */
  avatarUrlByPerson: Record<string, string | null>;
  /** Papel (dev/tester) inferido de cada pessoa — ver `BoardDataResponse.developerRoles`. */
  developerRoles: Record<string, 'dev' | 'tester'>;
  /** Configuração (horas/PF e prazos) por sprint — sem entrada aqui, a sprint usa o padrão do
   * sistema pra horas/PF e não tem nenhuma régua de prazo. Editável pelo ícone de engrenagem ao
   * lado da pill de cada sprint. */
  sprintSettingsById: Record<string, SprintSettings>;
  onSprintSettingsSaved: (sprintId: string, settings: SprintSettings) => void;
  /** Chamado pelo popover do agrupador (checkbox individual ou "Marcar/Desmarcar todas"). */
  onGroupSelectionChange: (sprintIds: string[], checked: boolean) => void;
  /** Chamado ao clicar na pill do agrupador (fora da seta de abrir/fechar) — filtro efêmero, igual ao clique numa pill de sprint individual. */
  onGroupClick: (sprintIds: string[], shiftKey: boolean) => void;
}) {
  // Sprint cujo pop-up de configuração (engrenagem) está aberto no momento; null = nenhum.
  const [gearSprintId, setGearSprintId] = useState<string | null>(null);
  // Tipo de agrupador cujo popover de marcação está aberto no momento; null = nenhum.
  const [openGroupType, setOpenGroupType] = useState<SprintGroupType | null>(null);
  const [expandedBugs, setExpandedBugs] = useState<Set<string>>(new Set());
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const [dayWidth, setDayWidth] = useState(MIN_COLUMN_WIDTH);
  const [searchQuery, setSearchQuery] = useState('');
  const [hideDone, setHideDone] = useState(false);
  const [deadlinesActive, setDeadlinesActive] = useState(getInitialDeadlinesActive);
  useEffect(() => {
    localStorage.setItem(SHOW_DEADLINES_STORAGE_KEY, String(deadlinesActive));
  }, [deadlinesActive]);
  // Filtro por clique na legenda: Implementação/Teste isolam uma fase (mutuamente exclusivas entre
  // si); Bug/Atraso são toggles independentes que se combinam entre si e com a fase (E lógico).
  const [phaseFilter, setPhaseFilter] = useState<'impl' | 'test' | null>(null);
  const [bugFilterActive, setBugFilterActive] = useState(false);
  const [atrasoFilterActive, setAtrasoFilterActive] = useState(false);
  const [addedLateFilterActive, setAddedLateFilterActive] = useState(false);
  const [earlyDeliveryFilterActive, setEarlyDeliveryFilterActive] = useState(false);
  const [myTasksFilterActive, setMyTasksFilterActive] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  function handlePhaseFilterClick(phase: 'impl' | 'test') {
    setPhaseFilter((prev) => (prev === phase ? null : phase));
  }

  const filtered = useMemo(() => {
    const bySprint = sprintFilter.length === 0 ? activities : activities.filter((a) => sprintFilter.includes(a.sprintId));
    const byDone = hideDone ? bySprint.filter((a) => !a.isDone && !a.testDone) : bySprint;
    const byLegend = byDone.filter((a) =>
      matchesLegendFilter(a, {
        bugOnly: bugFilterActive,
        atrasoOnly: atrasoFilterActive,
        addedLateOnly: addedLateFilterActive,
        earlyDeliveryOnly: earlyDeliveryFilterActive,
        myTasksOnly: myTasksFilterActive,
        currentUserDisplayName,
      }),
    );
    const query = searchQuery.trim().toLowerCase();
    if (!query) return byLegend;
    return byLegend.filter(
      (a) =>
        a.title.toLowerCase().includes(query) ||
        a.key.toLowerCase().includes(query) ||
        a.developer.toLowerCase().includes(query) ||
        (a.tester ?? '').toLowerCase().includes(query),
    );
  }, [
    activities,
    sprintFilter,
    hideDone,
    bugFilterActive,
    atrasoFilterActive,
    addedLateFilterActive,
    earlyDeliveryFilterActive,
    myTasksFilterActive,
    currentUserDisplayName,
    searchQuery,
  ]);

  // Atividades com bug visíveis no momento (respeita os filtros atuais) — base do botão "Expandir
  // todos os bugs"; atividades sem bug nenhum não têm o que expandir.
  const activitiesWithBugs = useMemo(() => filtered.filter((a) => a.bugs.length > 0), [filtered]);
  const allBugsExpanded =
    activitiesWithBugs.length > 0 && activitiesWithBugs.every((a) => expandedBugs.has(a.key));
  function toggleAllBugs() {
    setExpandedBugs(allBugsExpanded ? new Set() : new Set(activitiesWithBugs.map((a) => a.key)));
  }

  // Composição de cada sprint (para os números/tooltip dos botões de filtro) — sempre sobre TODAS
  // as atividades daquela sprint, independente de busca/"ocultar concluídas" ativos no momento.
  const activitiesBySprintId = useMemo(() => {
    const map = new Map<string, Activity[]>();
    for (const a of activities) {
      const list = map.get(a.sprintId);
      if (list) list.push(a);
      else map.set(a.sprintId, [a]);
    }
    return map;
  }, [activities]);

  // Soma de concluídas/total das sprints selecionadas — só faz sentido mostrar com 2+ selecionadas,
  // já que com 0 ou 1 os números já aparecem no próprio botão ("Todas as sprints" ou a sprint única).
  const selectedSprintsCompletion = useMemo(() => {
    if (sprintFilter.length < 2) return null;
    const selectedActivities = activities.filter((a) => sprintFilter.includes(a.sprintId));
    return { completion: computeSprintCompletion(selectedActivities), tooltip: formatStatusBreakdownTooltip(selectedActivities) };
  }, [activities, sprintFilter]);

  const sprintGroups = useMemo(() => groupSprintsByType(sprints, sprintSettingsById), [sprints, sprintSettingsById]);
  const groupedSprintIds = useMemo(() => new Set(sprintGroups.flatMap((g) => g.sprints.map((s) => s.id))), [sprintGroups]);
  const allSprintIds = useMemo(() => sprints.map((s) => s.id), [sprints]);

  // Disponibilidade é uma propriedade da PESSOA, não do filtro de sprint/busca ativo no momento —
  // usa todas as atividades (todas as sprints), senão um dev alocado numa tarefa de outra sprint
  // aparece como "disponível" só porque essa tarefa está fora do filtro atual.
  const byDeveloperAcrossAllSprints = useMemo(() => new Map(groupByDeveloper(activities)), [activities]);
  // Projeção da fila inteira de atividades ainda não iniciadas de cada dev, encadeadas — mesmo um
  // dev já disponível (sem nada em andamento) ganha as barras, ancoradas em hoje (ver
  // `projectQueuedWindows`). "-" é só o placeholder de "sem dev vinculado" (ver mapActivity), não
  // faz sentido projetar fila pra "ninguém".
  const queuedProjectionsByDeveloper = useMemo(() => {
    const map = new Map<string, QueuedProjection[]>();
    for (const [developer, items] of byDeveloperAcrossAllSprints) {
      if (developer === '-') continue;
      const result = projectQueuedWindows(items, today, hoursPerDay, hoursPerPfBySprintId);
      if (result.length > 0) map.set(developer, result);
    }
    return map;
  }, [byDeveloperAcrossAllSprints, today, hoursPerDay, hoursPerPfBySprintId]);
  // Mapa achatado atividade->janela, pra procurar direto pela key na hora de renderizar cada linha
  // sem precisar saber de qual dev ela é (cada activity.key só pode estar na fila de UM dev).
  const projectedWindowByActivityKey = useMemo(() => {
    const map = new Map<string, TimelineWindow>();
    for (const projections of queuedProjectionsByDeveloper.values()) {
      for (const p of projections) map.set(p.activityKey, p.window);
    }
    return map;
  }, [queuedProjectionsByDeveloper]);

  const deadlineRulers = useMemo(
    () => resolveDeadlineRulers(deadlinesActive, sprintSettingsById, sprintFilter, sprints),
    [deadlinesActive, sprintSettingsById, sprintFilter, sprints],
  );

  const { minDate, maxDate } = useMemo(
    () =>
      computeDomain(activities, sprints, today, [
        ...deadlineRulers.map((r) => r.date),
        ...[...projectedWindowByActivityKey.values()].map((w) => w.end),
      ]),
    [activities, sprints, today, deadlineRulers, projectedWindowByActivityKey],
  );
  const days = useMemo(() => buildDayList(minDate, maxDate, today), [minDate, maxDate, today]);
  const dayIndexByDate = useMemo(() => new Map(days.map((d) => [d.date, d.index])), [days]);
  const currentMonthDays = useMemo(() => days.filter((d) => d.isCurrentMonth), [days]);

  const deadlineBarRulers = useMemo(() => deadlineRulers.filter((r) => r.display === 'bar'), [deadlineRulers]);
  const deadlineBadgeGroups = useMemo(() => groupDeadlineBadges(deadlineRulers, dayIndexByDate), [deadlineRulers, dayIndexByDate]);
  const deadlineBadgesByDate = useMemo(() => new Map(deadlineBadgeGroups.map((g) => [g.date, g.badges])), [deadlineBadgeGroups]);
  const maxDeadlineBadgeStack = useMemo(
    () => deadlineBadgeGroups.reduce((max, g) => Math.max(max, g.badges.length), 0),
    [deadlineBadgeGroups],
  );
  const dayHeaderHeight = 34 + maxDeadlineBadgeStack * DEADLINE_BADGE_ROW_HEIGHT;

  // Calcula a largura das colunas para que o mês atual (duração da sprint) preencha bem a tela
  // disponível, em vez de ficar com colunas estreitas de tamanho fixo em telas largas.
  useLayoutEffect(() => {
    function recompute() {
      const el = scrollRef.current;
      if (!el || currentMonthDays.length === 0) return;
      const available = el.clientWidth - LABEL_COL_WIDTH;
      const ideal = Math.floor(available / currentMonthDays.length);
      setDayWidth(Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, ideal)));
    }
    recompute();
    window.addEventListener('resize', recompute);
    return () => window.removeEventListener('resize', recompute);
  }, [currentMonthDays.length]);

  const dayPixelWidth = dayWidth;
  const realTimelineWidth = Math.max(1, days.length) * dayPixelWidth;
  const monthStartX = currentMonthDays[0] ? currentMonthDays[0].index * dayPixelWidth : 0;
  const timelineWidth = Math.max(realTimelineWidth, monthStartX + RIGHT_SCROLL_BUFFER);

  const grouped = useMemo(() => groupByDeveloper(filtered), [filtered]);
  const devsWorkingOnBugs = useMemo(() => {
    const set = new Set<string>();
    for (const a of activities) {
      for (const bug of a.bugs) {
        const responsible = resolveBugResponsible(bug, a.tester);
        if (responsible && !isResolvedBug(bug.status)) set.add(responsible);
      }
    }
    return set;
  }, [activities]);
  const availableDevs = useMemo(
    () =>
      [...byDeveloperAcrossAllSprints.entries()]
        .filter(([developer, items]) => isDeveloperAvailable(items) && !devsWorkingOnBugs.has(developer))
        .map(([developer]) => developer)
        .sort((a, b) => a.localeCompare(b)),
    [byDeveloperAcrossAllSprints, devsWorkingOnBugs],
  );

  function toggleIn(setter: typeof setExpandedBugs, key: string) {
    setter((prev) => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  }

  /** Posiciona uma data na régua (início do dia). */
  function x(dateISO: string): number {
    const exact = dayIndexByDate.get(dateISO);
    if (exact !== undefined) return exact * dayPixelWidth;
    // Cai num fim de semana/feriado (ex.: "hoje"): avança até o próximo dia útil visível.
    let cursor = dateISO;
    for (let i = 0; i < 14; i++) {
      cursor = addDays(cursor, 1);
      const idx = dayIndexByDate.get(cursor);
      if (idx !== undefined) return idx * dayPixelWidth;
    }
    return dateISO < minDate ? 0 : (days.length - 1) * dayPixelWidth;
  }

  const todayX = x(today);

  const hasResults = filtered.length > 0;

  // Ao carregar/mudar o período (ou recalcular a largura das colunas), começa no início do mês
  // atual em vez do dia mais antigo (que pode ser uma tarefa herdada de meses atrás) — quem quiser
  // ver antes rola para a esquerda. Também reaplica quando a busca deixa de estar vazia: sem isso,
  // o navegador zera o scrollLeft sozinho enquanto o empty state (bem mais estreito) está visível,
  // e a posição nunca volta quando os resultados reaparecem.
  useEffect(() => {
    if (!hasResults) return;
    const start = currentMonthDays[0] ? currentMonthDays[0].index * dayPixelWidth : todayX;
    scrollRef.current?.scrollTo({ left: Math.max(0, start) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minDate, maxDate, dayPixelWidth, hasResults]);

  function handleMouseMove(e: React.MouseEvent<HTMLDivElement>) {
    const container = scrollRef.current;
    if (!container) return;
    // Usa o retângulo do container com scroll (não o do conteúdo interno, que fica cada vez
    // mais deslocado para a esquerda conforme rola) para saber se o mouse está sobre a coluna
    // fixa de atividade/bugs (sticky) ou de fato sobre as colunas de dia.
    const containerRect = container.getBoundingClientRect();
    const viewportX = e.clientX - containerRect.left;
    if (viewportX < LABEL_COL_WIDTH) {
      setHover(null);
      return;
    }
    const localX = viewportX - LABEL_COL_WIDTH + container.scrollLeft;
    if (localX < 0 || localX > timelineWidth) {
      setHover(null);
      return;
    }
    setHover({ x: localX, y: e.clientY - containerRect.top });
  }

  const hoverDayIndex = hover ? Math.floor(hover.x / dayPixelWidth) : null;
  const hoverDate = hoverDayIndex !== null ? days[hoverDayIndex]?.date ?? null : null;
  // Largura da régua de destaque: a coluna do dia inteiro — mesma largura usada para desenhar
  // aquela coluna na régua.
  const hoverColumnWidth = dayPixelWidth;
  const hoverColumnLeft = hoverDate !== null ? x(hoverDate) : null;

  const gearSprint = gearSprintId ? sprints.find((s) => s.id === gearSprintId) ?? null : null;

  return (
    <>
      {gearSprint && (
        <SprintSettingsPopup
          sprint={gearSprint}
          settings={sprintSettingsById[gearSprint.id]}
          allSprints={sprints}
          sprintSettingsById={sprintSettingsById}
          onClose={() => setGearSprintId(null)}
          onSaved={onSprintSettingsSaved}
        />
      )}
      {/* Um único painel contínuo (sem gap entre as partes) do topo até o fim da tela: filtros +
          legenda ficam fixos aqui em cima, encostados na régua de dias — só a tabela por baixo rola,
          aproveitando o máximo de altura possível. */}
      <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        minHeight: 0,
        border: '1px solid var(--gridline)',
        borderRadius: 10,
        background: 'var(--surface-1)',
        overflow: 'hidden',
      }}
    >
      <div style={{ padding: '12px 14px 0', flexShrink: 0 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <FilterPill
            label="Todas as sprints"
            active={sprintFilter.length === 0}
            onClick={() => onSprintClick('all', false)}
            completion={computeSprintCompletion(activities)}
            tooltip={formatStatusBreakdownTooltip(activities)}
          />
          {sprintGroups.map((group) => {
            const groupActivities = group.sprints.flatMap((s) => activitiesBySprintId.get(s.id) ?? []);
            return (
              <SprintGroupPill
                key={group.type}
                group={group}
                open={openGroupType === group.type}
                onToggleOpen={() => setOpenGroupType((prev) => (prev === group.type ? null : group.type))}
                onClose={() => setOpenGroupType(null)}
                allSprintIds={allSprintIds}
                sprintFilter={sprintFilter}
                onGroupSelectionChange={onGroupSelectionChange}
                onGroupClick={onGroupClick}
                completion={computeSprintCompletion(groupActivities)}
                tooltip={formatStatusBreakdownTooltip(groupActivities)}
                onGearClick={(sprintId) => {
                  setOpenGroupType(null);
                  setGearSprintId(sprintId);
                }}
              />
            );
          })}
          {sprints.map((s) => {
            if (groupedSprintIds.has(s.id)) return null;
            const sprintActivities = activitiesBySprintId.get(s.id) ?? [];
            return (
              <FilterPill
                key={s.id}
                label={s.name}
                active={sprintFilter.includes(s.id)}
                onClick={(e) => onSprintClick(s.id, e.shiftKey)}
                completion={computeSprintCompletion(sprintActivities)}
                tooltip={formatStatusBreakdownTooltip(sprintActivities)}
                onGearClick={() => setGearSprintId(s.id)}
                gearTooltip={`Configurar horas/PF e prazos de "${s.name}"`}
              />
            );
          })}
          {selectedSprintsCompletion && (
            <span
              title={selectedSprintsCompletion.tooltip}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '6px 14px',
                fontSize: 11.5,
                fontWeight: 700,
                color: 'var(--text-primary)',
                background: 'color-mix(in srgb, var(--series-impl) 16%, transparent)',
                border: '1px solid var(--series-impl)',
                borderRadius: 20,
              }}
            >
              Selecionadas: {selectedSprintsCompletion.completion.doneCount}/{selectedSprintsCompletion.completion.totalCount} (
              {selectedSprintsCompletion.completion.percent}%)
            </span>
          )}
          <div style={{ display: 'flex', gap: 14, alignItems: 'center', marginLeft: 'auto' }}>
            <SwitchPill active={hideDone} onClick={() => setHideDone((v) => !v)} label="Ocultar concluídas/Ag. liberação" />
            <SwitchPill active={deadlinesActive} onClick={() => setDeadlinesActive((v) => !v)} label="Mostrar deadlines" />
            {activitiesWithBugs.length > 0 && (
              <SwitchPill active={allBugsExpanded} onClick={toggleAllBugs} label="Expandir todos os bugs" />
            )}
            <div style={{ position: 'relative' }}>
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar por tarefa, dev ou tester..."
                style={{
                  padding: `6px ${searchQuery ? 28 : 12}px 6px 12px`,
                  fontSize: 11.5,
                  borderRadius: 20,
                  border: '1px solid var(--baseline)',
                  background: 'var(--surface-1)',
                  color: 'var(--text-primary)',
                  fontFamily: 'inherit',
                  minWidth: 220,
                }}
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  aria-label="Limpar busca"
                  style={{
                    position: 'absolute',
                    right: 8,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    color: 'var(--text-muted)',
                    fontSize: 15,
                    lineHeight: 1,
                    padding: 2,
                  }}
                >
                  ×
                </button>
              )}
            </div>
          </div>
        </div>

        <p style={{ fontSize: 10.5, color: 'var(--text-muted)', margin: '6px 0 0' }}>
          Segure <strong>Shift</strong> e clique para combinar várias sprints no filtro.
        </p>
      </div>

      <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--gridline)', flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <Legend
            phaseFilter={phaseFilter}
            onPhaseFilterClick={handlePhaseFilterClick}
            bugFilterActive={bugFilterActive}
            onBugFilterClick={() => setBugFilterActive((v) => !v)}
            atrasoFilterActive={atrasoFilterActive}
            onAtrasoFilterClick={() => setAtrasoFilterActive((v) => !v)}
            addedLateFilterActive={addedLateFilterActive}
            onAddedLateFilterClick={() => setAddedLateFilterActive((v) => !v)}
            earlyDeliveryFilterActive={earlyDeliveryFilterActive}
            onEarlyDeliveryFilterClick={() => setEarlyDeliveryFilterActive((v) => !v)}
          />
          <MyTasksFilterButton
            active={myTasksFilterActive}
            disabled={!currentUserDisplayName}
            onClick={() => setMyTasksFilterActive((v) => !v)}
          />
        </div>
        {availableDevs.length > 0 && (
          <p style={{ margin: '8px 0 0', fontSize: 10.5, color: 'var(--text-secondary)' }}>
            <span style={{ marginRight: 4 }}>⚠️</span>
            <strong>Devs disponíveis:</strong> {availableDevs.join(', ')}
          </p>
        )}
      </div>

      <div ref={scrollRef} style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
        {filtered.length === 0 ? (
          <EmptyState searchQuery={searchQuery} onClearSearch={() => setSearchQuery('')} />
        ) : (
        <div
          style={{
            position: 'relative',
            display: 'grid',
            gridTemplateColumns: `${LABEL_COL_WIDTH}px ${timelineWidth}px`,
            width: LABEL_COL_WIDTH + timelineWidth,
          }}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHover(null)}
        >
          {currentMonthDays.length > 0 && (
            <div
              title="Mês atual"
              style={{
                position: 'absolute',
                top: 0,
                bottom: 0,
                left: LABEL_COL_WIDTH + currentMonthDays[0].index * dayPixelWidth,
                width: (currentMonthDays[currentMonthDays.length - 1].index - currentMonthDays[0].index + 1) * dayPixelWidth,
                background: 'color-mix(in srgb, var(--series-impl) 7%, transparent)',
                pointerEvents: 'none',
              }}
            />
          )}

          {/* `display: contents` — expõe as duas células diretamente como itens do grid unificado
              acima (linha inteira da timeline), em vez de criar um mini-grid isolado só pra elas.
              Isso é o que dá "espaço" pro cabeçalho ficar sticky por toda a rolagem: um grid do
              tamanho de uma linha só (34px) não tem onde o sticky "flutuar" ao rolar milhares de
              pixels de conteúdo abaixo dele. */}
          <div style={{ display: 'contents' }}>
            <div
              style={{
                position: 'sticky',
                top: 0,
                left: 0,
                zIndex: 3,
                background: 'var(--surface-1)',
                padding: '8px 14px',
                fontSize: 10.5,
                fontWeight: 700,
                color: 'var(--text-muted)',
                textTransform: 'uppercase',
                letterSpacing: 0.3,
                borderBottom: '1px solid var(--gridline)',
                borderRight: '1px solid var(--gridline)',
              }}
            >
              Atividade
            </div>
            <div
              style={{
                position: 'sticky',
                top: 0,
                zIndex: 2,
                background: 'var(--surface-1)',
                height: dayHeaderHeight,
                borderBottom: '1px solid var(--gridline)',
              }}
            >
              {days.map((day) => (
                <div
                  key={day.date}
                  style={{
                    position: 'absolute',
                    left: day.index * dayPixelWidth,
                    width: dayPixelWidth,
                    top: 0,
                    bottom: 0,
                    borderLeft: day.isMonthStart ? '1px solid var(--baseline)' : undefined,
                    textAlign: 'center',
                  }}
                >
                  <div
                    style={{
                      fontSize: 10,
                      fontWeight: day.date === today || day.isCurrentMonth ? 700 : 400,
                      color: day.date === today ? 'var(--status-critical)' : day.isCurrentMonth ? 'var(--text-primary)' : 'var(--text-secondary)',
                      paddingTop: 4,
                    }}
                  >
                    {day.dayOfMonth}
                  </div>
                  {day.isMonthStart && (
                    <div
                      style={{
                        fontSize: 9,
                        fontWeight: 700,
                        color: day.isCurrentMonth ? 'var(--series-impl)' : 'var(--text-muted)',
                        textTransform: 'uppercase',
                      }}
                    >
                      {day.monthLabel}
                    </div>
                  )}
                  {(deadlineBadgesByDate.get(day.date) ?? []).map((badge) => (
                    <div
                      key={badge.key}
                      title={`${badge.label} (${formatFullDate(badge.date)})`}
                      style={{
                        fontSize: 7.5,
                        fontWeight: 700,
                        lineHeight: '10px',
                        color: '#fff',
                        background: badge.color,
                        borderRadius: 3,
                        padding: '1px 3px',
                        margin: '2px 2px 0',
                      }}
                    >
                      {badge.badgeText}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>

          {grouped.map(([developer, items]) => {
            const developerActivities = byDeveloperAcrossAllSprints.get(developer) ?? [];
            const available = isDeveloperAvailable(developerActivities);
            const workingOnBugs = available && devsWorkingOnBugs.has(developer);
            const projections = queuedProjectionsByDeveloper.get(developer) ?? [];
            const availabilityDate = shouldShowAvailabilityDate(developer, available)
              ? (projections.length > 0
                  ? projections[projections.length - 1].window.end
                  : projectDeveloperAvailabilityDate(developerActivities, today, hoursPerDay))
              : null;
            return (
            <div key={developer} style={{ display: 'contents' }}>
              <div
                style={{
                  position: 'sticky',
                  left: 0,
                  zIndex: 2,
                  background: 'color-mix(in srgb, var(--series-impl) 12%, var(--surface-1))',
                  color: 'var(--series-impl)',
                  fontWeight: 700,
                  fontSize: 11,
                  padding: '5px 14px',
                  borderBottom: '1px solid var(--gridline)',
                  borderRight: '1px solid var(--gridline)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                }}
              >
                {developer}
                {available && (
                  <Tag color={workingOnBugs ? 'var(--series-bug)' : 'var(--status-good)'}>
                    {workingOnBugs
                      ? '✓ Atuando em bugs'
                      : '✓ Disponível'}
                  </Tag>
                )}
                {availabilityDate && (
                  <span style={{ color: 'var(--text-muted)', fontWeight: 400, fontSize: 10 }}>
                    Projeção de disponibilidade em {formatShort(availabilityDate)}
                  </span>
                )}
              </div>
              <div style={{ background: 'color-mix(in srgb, var(--series-impl) 12%, var(--surface-1))', borderBottom: '1px solid var(--gridline)' }} />
              {items.map((activity) => (
                <ActivityRow
                  key={activity.key}
                  activity={activity}
                  x={x}
                  todayX={todayX}
                  today={today}
                  dayPixelWidth={dayPixelWidth}
                  hoursPerDay={hoursPerDay}
                  bugsExpanded={expandedBugs.has(activity.key) || bugFilterActive}
                  onToggleBugs={() => toggleIn(setExpandedBugs, activity.key)}
                  phaseFilter={phaseFilter}
                  hidePhaseBars={bugFilterActive}
                  dashDelayBar={dashDelayBar}
                  projectedImplWindow={projectedWindowByActivityKey.get(activity.key) ?? null}
                  avatarUrlByPerson={avatarUrlByPerson}
                  developerRoles={developerRoles}
                />
              ))}
            </div>
            );
          })}

          {days
            .filter((d) => d.isMonthStart)
            .map((day) => (
                <div
                  key={day.date}
                  style={{
                    position: 'absolute',
                    top: dayHeaderHeight,
                    bottom: 0,
                    left: LABEL_COL_WIDTH + day.index * dayPixelWidth,
                    width: 1,
                    background: 'var(--baseline)',
                    pointerEvents: 'none',
                  }}
                />
              ))}

          <div
            title={`Hoje (${formatShort(today)})`}
            style={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              left: LABEL_COL_WIDTH + todayX,
              width: 2,
              background: 'var(--status-critical)',
              pointerEvents: 'none',
            }}
          />

          {deadlineBarRulers.map((ruler) => (
            <div
              key={ruler.key}
              className={ruler.pulse ? 'deadline-ruler' : undefined}
              title={`${ruler.label} (${formatFullDate(ruler.date)})`}
              style={{
                position: 'absolute',
                top: 0,
                bottom: 0,
                left: LABEL_COL_WIDTH + x(ruler.date),
                width: 2,
                background: ruler.color,
                pointerEvents: 'none',
                zIndex: 3,
              }}
            />
          ))}

          {hoverDate && hover && hoverColumnLeft !== null && (
            <>
              <div
                style={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  left: LABEL_COL_WIDTH + hoverColumnLeft,
                  width: hoverColumnWidth,
                  background: 'color-mix(in srgb, var(--text-muted) 14%, transparent)',
                  pointerEvents: 'none',
                }}
              />
              <div
                style={{
                  position: 'absolute',
                  top: Math.max(2, hover.y - 22),
                  left: LABEL_COL_WIDTH + hoverColumnLeft + hoverColumnWidth / 2,
                  transform: 'translateX(-50%)',
                  background: 'var(--text-primary)',
                  color: 'var(--surface-1)',
                  fontSize: 10,
                  fontWeight: 700,
                  padding: '1px 6px',
                  borderRadius: 4,
                  whiteSpace: 'nowrap',
                  pointerEvents: 'none',
                  zIndex: 4,
                }}
              >
                {formatShort(hoverDate)}
              </div>
            </>
          )}
        </div>
        )}
      </div>
    </div>
    </>
  );
}

function ActivityRow({
  activity,
  x,
  todayX,
  today,
  dayPixelWidth,
  hoursPerDay,
  bugsExpanded,
  onToggleBugs,
  phaseFilter,
  hidePhaseBars,
  dashDelayBar,
  projectedImplWindow,
  avatarUrlByPerson,
  developerRoles,
}: {
  activity: Activity;
  x: (d: string) => number;
  todayX: number;
  today: string;
  dayPixelWidth: number;
  hoursPerDay: number;
  bugsExpanded: boolean;
  onToggleBugs: () => void;
  phaseFilter: 'impl' | 'test' | null;
  hidePhaseBars: boolean;
  dashDelayBar: boolean;
  /** Janela de Implementação projetada pra essa atividade, quando ela é a próxima da fila do dev
   * (ver `projectNextQueuedWindow`) — null fora desse caso (inclusive quando a atividade já
   * começou, ou quando ela nem é a "próxima" da fila do dev). */
  projectedImplWindow: TimelineWindow | null;
  /** URL do avatar de cada pessoa — ver `BoardDataResponse.avatarUrlByPerson`. */
  avatarUrlByPerson: Record<string, string | null>;
  /** Papel (dev/tester) inferido de cada pessoa — ver `BoardDataResponse.developerRoles`. */
  developerRoles: Record<string, 'dev' | 'tester'>;
}) {
  const [showStatusHistory, setShowStatusHistory] = useState(false);
  const showImplBar = !hidePhaseBars && phaseFilter !== 'test';
  const showTestBar = !hidePhaseBars && phaseFilter !== 'impl';
  const bugCount = activity.bugs.length;

  // Caixa tracejada = janela ESTIMADA (fixa, nunca muda) — a "expectativa".
  const implBoxLeft = activity.implWindow && x(activity.implWindow.start);
  const implBoxRight = activity.implWindow && x(activity.implWindow.end);

  // Uma vez que a PRÓPRIA fase está concluída, o dia a dia com gaps deixa de ser útil pra ela —
  // mostra só um bloco sólido único com o total apontado. Isso é por fase: a Implementação pode
  // fechar bem antes do Teste (ou vice-versa), e não faz sentido continuar marcando "gap" nos dias
  // de espera de uma fase que o próprio dev/tester já entregou.
  const implPhaseDone = activity.implDone || activity.isDone;
  const testPhaseDone = activity.testDone || activity.isDone;
  const { implHoursByDate, testHoursByDate } = computeDailyHours(activity);

  // Início real do teste = data do primeiro apontamento de horas na subtarefa de Teste — a data de
  // criação da subtarefa (ou de conclusão da Implementação) não indica que o teste começou de fato.
  const firstTestWorklogDate = activity.worklogEntries.find((e) => e.subtaskType === 'Teste')?.date ?? null;
  const testHasLoggedHours = firstTestWorklogDate !== null || (activity.testLoggedHours ?? 0) > 0;
  const testHasRealProgress = testHasLoggedHours || activity.testDone;

  const projectedTestWindow = projectTestWindow({ testWindow: activity.testWindow, testHasRealProgress, implPhaseDone, today });
  const projectedTestStart = projectedTestWindow?.start ?? null;
  const projectedTestEnd = projectedTestWindow?.end ?? null;
  const testWindowIsProjected =
    activity.testWindow !== null && projectedTestStart !== null && projectedTestStart !== activity.testWindow.start;
  const testBoxLeft = projectedTestStart ? x(projectedTestStart) : null;
  const testBoxRight = projectedTestEnd ? x(projectedTestEnd) : null;
  const hasBothWindows =
    implBoxLeft !== null && implBoxLeft !== undefined && implBoxRight !== null && implBoxRight !== undefined &&
    testBoxLeft !== null && testBoxLeft !== undefined && testBoxRight !== null && testBoxRight !== undefined;

  // Preenchimento = progresso REAL ("realizado"), dia a dia conforme os apontamentos — dá pra ver
  // exatamente em quais dias o dev/tester trabalhou e onde ficaram os gaps (dias úteis sem
  // apontamento). Cresce do início real até hoje (ou até a entrega), passando da caixa quando
  // atrasa — nesse caso a caixa marca onde deveria ter terminado.
  const lastImplWorklogDate = lastWorklogDate(activity.worklogEntries, 'Implementação');
  const implFillEndDate = computeImplFillEndDate({
    implWindow: activity.implWindow,
    implPhaseDone,
    lastImplWorklogDate,
    firstTestWorklogDate,
    isDone: activity.isDone,
    deliveredDate: activity.deliveredDate,
    today,
  });
  // Bloco sólido (fase concluída): o último dia real de trabalho pode ter sido parcial (ex.: 4h de
  // uma jornada de 6h30) — sem esse acréscimo proporcional, esse dia simplesmente desaparecia da
  // barra (o traço vai até o INÍCIO do dia, não o fim).
  const implFillRight = implFillEndDate
    ? x(implFillEndDate) + (implPhaseDone ? dayFillRatio(implHoursByDate.get(implFillEndDate) ?? 0, hoursPerDay) * dayPixelWidth : 0)
    : null;
  // Só pra ancorar o avatar: diferente de `implFillRight` (usado também pra detectar atraso/overrun,
  // não pode mudar), quando a fase ainda está em andamento o preenchimento é desenhado dia a dia
  // (`buildDailyFillCells`) e cada dia útil ocupa a coluna INTEIRA (`dayPixelWidth`), cheia ou não —
  // o pixel mais à direita de fato pintado fica um `dayPixelWidth` depois de `implFillRight`.
  const implFillVisualRight = implFillRight !== null ? implFillRight + (implPhaseDone ? 0 : dayPixelWidth) : null;

  const testFillRange = computeTestFillRange({
    testWindow: activity.testWindow,
    firstTestWorklogDate,
    testHasLoggedHours,
    testPhaseDone,
    isDone: activity.isDone,
    testDone: activity.testDone,
    deliveredDate: activity.deliveredDate,
    today,
  });
  const testFillStartDate = testFillRange?.start ?? null;
  const testFillEndDate = testFillRange?.end ?? null;
  const testFillRight = testFillEndDate
    ? x(testFillEndDate) + (testPhaseDone ? dayFillRatio(testHoursByDate.get(testFillEndDate) ?? 0, hoursPerDay) * dayPixelWidth : 0)
    : null;
  // Mesmo racional de `implFillVisualRight` — ver o comentário lá.
  const testFillVisualRight = testFillRight !== null ? testFillRight + (testPhaseDone ? 0 : dayPixelWidth) : null;
  // Atrasada: cada fase ainda em aberto mostra sua própria barra vermelha, preenchendo dia a dia
  // pelos apontamentos do mesmo jeito que quando está em dia — em vez de uma faixa vermelha única
  // por cima de tudo. Uma fase já concluída fica verde mesmo que a tarefa como um todo esteja
  // atrasada por causa da outra fase.
  const implFillColor = implPhaseDone ? 'var(--status-good)' : activity.isOverdue ? 'var(--status-critical)' : 'var(--series-impl)';
  const testFillColor = testPhaseDone ? 'var(--status-good)' : activity.isOverdue ? 'var(--status-critical)' : 'var(--series-test)';
  const implFillCells =
    !activity.implWindow || implFillRight === null
      ? []
      : implPhaseDone
        ? renderSimpleFill(
            implBoxLeft!,
            implFillRight,
            implFillColor,
            activity.implLoggedHours !== null
              ? `Implementação (realizado): ${formatHoursMinutes(activity.implLoggedHours)} apontadas${activity.implEstimatedHours !== null ? ` de ${formatHoursMinutes(activity.implEstimatedHours)} previstas` : ''}`
              : `Em andamento desde ${formatShort(activity.implWindow.start)}`,
            IMPL_BAND_TOP + 6,
          )
        : buildDailyFillCells({
            startDate: activity.implWindow.start,
            endDate: implFillEndDate!,
            hoursByDate: implHoursByDate,
            hoursPerDay,
            x,
            dayPixelWidth,
            color: implFillColor,
            top: IMPL_BAND_TOP + 6,
          });
  const testFillCells = !testHasRealProgress || !testFillStartDate || testFillRight === null
    ? []
    : testPhaseDone
      ? renderSimpleFill(
          x(testFillStartDate),
          testFillRight,
          testFillColor,
          activity.testLoggedHours !== null
            ? `Teste (realizado): ${formatHoursMinutes(activity.testLoggedHours)} apontadas${activity.testEstimatedHours !== null ? ` de ${formatHoursMinutes(activity.testEstimatedHours)} previstas` : ''}`
            : `Em andamento desde ${formatShort(testFillStartDate)}`,
          TEST_BAND_TOP + 6,
        )
      : buildDailyFillCells({
          startDate: testFillStartDate,
          endDate: testFillEndDate!,
          hoursByDate: testHoursByDate,
          hoursPerDay,
          x,
          dayPixelWidth,
          color: testFillColor,
          top: TEST_BAND_TOP + 6,
        });

  return (
    <div className="timeline-row" style={{ display: 'contents' }}>
      <div
        className="timeline-row-info"
        style={{
          position: 'sticky',
          left: 0,
          zIndex: 1,
          background: 'var(--surface-1)',
          padding: '7px 14px',
          borderBottom: '1px solid var(--gridline)',
          borderRight: '1px solid var(--gridline)',
          fontSize: 11.5,
        }}
      >
        {activity.notImpactsDeploy && (
          <div
            style={{ position: 'absolute', top: 4, right: 6 }}
            title='Rótulo "não-impacta-deploy": pode ficar de fora de um deploy sem bloquear a publicação.'
          >
            <Badge color="var(--status-good)">Não impacta deploy</Badge>
          </div>
        )}
        <div style={{ display: 'flex', gap: 14 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <a
              href={activity.url}
              target="_blank"
              rel="noreferrer"
              title={worklogTooltip(activity.worklogEntries)}
              style={{ fontWeight: 600, color: 'var(--text-primary)', textDecoration: 'none' }}
            >
              {activity.key} - {activity.title}
            </a>
            <button
              onClick={() => setShowStatusHistory(true)}
              title="Ver tempo em cada status"
              style={{ background: 'none', border: 'none', padding: 0, marginLeft: 6, fontSize: 11, cursor: 'pointer', opacity: 0.7 }}
            >
              ℹ️
            </button>
            {showStatusHistory && <StatusHistoryModal activity={activity} onClose={() => setShowStatusHistory(false)} />}
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: 3, fontSize: 10.5, color: 'var(--text-secondary)' }}>
              <StatusBadge activity={activity} />
              {activity.isCarried && <Tag color="var(--status-warning)">🕓 Herdada</Tag>}
              {activity.addedAfterSprintStart && (
                <span title={activity.sprintEnteredAt ? `Entrou na sprint em ${formatShort(activity.sprintEnteredAt.slice(0, 10))}` : undefined}>
                  <Tag color="var(--status-warning)">➕ Adicionada</Tag>
                </span>
              )}
              {activity.legalRequirement && (
                <span title={`Exigência: ${activity.legalRequirement}${activity.legalDeadline ? ` · Data final: ${formatShort(activity.legalDeadline)}` : ''}`}>
                  <Tag color="var(--status-serious)">
                    ⚖️ Exigência legal
                    {activity.legalDeadline ? ` · ${formatShort(activity.legalDeadline)}` : ''}
                  </Tag>
                </span>
              )}
              {activity.earlyDelivery && (
                <span title={`Rótulo "liberacao_antecipada"${activity.legalDeadline ? ` · Data final: ${formatShort(activity.legalDeadline)}` : ''}`}>
                  <Tag color="var(--status-good)">
                    🚀 Entrega antecipada
                    {activity.legalDeadline ? ` · ${formatShort(activity.legalDeadline)}` : ''}
                  </Tag>
                </span>
              )}
              {activity.featureFlag && (
                <span title='Rótulo "feature-flag"'>
                  <Tag color="var(--status-warning)">🚩 Liberação restrita (feature flag)</Tag>
                </span>
              )}
              {(activity.isDone || activity.testDone) && activity.deliveredOnTime !== null && (
                <Tag color={activity.deliveredOnTime ? 'var(--status-good)' : 'var(--status-critical)'}>
                  {activity.deliveredOnTime ? '✓ No prazo' : '✗ Fora do prazo'}
                </Tag>
              )}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 1, marginTop: 3, fontSize: 10.5, color: 'var(--text-secondary)' }}>
              {!activity.notStarted && (
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Início dev: </span>
                  {formatShort(activity.startDate)}
                </div>
              )}
              {activity.implDoneDate && (
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Fim dev: </span>
                  {formatShort(activity.implDoneDate)}
                </div>
              )}
              {firstTestWorklogDate && (
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Início teste: </span>
                  {formatShort(firstTestWorklogDate)}
                </div>
              )}
              {(activity.isDone || activity.testDone) && activity.deliveredDate && (
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Fim teste: </span>
                  {formatShort(activity.deliveredDate)}
                </div>
              )}
              {activity.isOverdue && activity.dueDate && (
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Atrasada desde: </span>
                  {formatShort(activity.dueDate)}
                </div>
              )}
            </div>
            {bugCount > 0 && (
              <button onClick={onToggleBugs} style={{ ...toggleButtonStyle, marginTop: 4 }}>
                {bugCount} bug{bugCount > 1 ? 's' : ''} <span style={{ display: 'inline-block', transform: bugsExpanded ? 'rotate(90deg)' : 'none' }}>▸</span>
              </button>
            )}
          </div>
          <SideList activity={activity} avatarUrlByPerson={avatarUrlByPerson} developerRoles={developerRoles} />
        </div>
      </div>
      <div
        className="timeline-row-bars"
        style={{ display: 'flex', alignItems: 'center', minHeight: hasBothWindows ? BARS_ROW_HEIGHT : 34, borderBottom: '1px solid var(--gridline)' }}
      >
        {/* Altura fixa igual à das barras + `align-items: center` no pai: quando a linha fica mais
            alta que as barras (puxada pela coluna de info, que tem mais texto), esse bloco fica
            centralizado em vez de grudado no topo com um vão vazio embaixo. */}
        <div style={{ position: 'relative', width: '100%', height: hasBothWindows ? BARS_ROW_HEIGHT : 34 }}>
          {hasBothWindows ? (
            <>
              {showImplBar && (
                <PhaseBar
                  boxLeft={implBoxLeft!}
                  boxRight={implBoxRight!}
                  fillRight={implFillRight!}
                  fillVisualRight={implFillVisualRight!}
                  boxColor="var(--series-impl)"
                  boxTitle={`Implementação (previsto): ${formatShort(activity.implWindow!.start)} a ${formatShort(activity.implWindow!.end)}`}
                  markerTitle={`Previsão era terminar a Implementação até ${formatShort(activity.implWindow!.end)}`}
                  fillCells={implFillCells}
                  bandTop={IMPL_BAND_TOP}
                  dashDelayBar={dashDelayBar}
                  personName={activity.developer}
                  avatarUrl={avatarUrlByPerson[activity.developer]}
                />
              )}
              {showTestBar && (
                <PhaseBar
                  boxLeft={testBoxLeft!}
                  boxRight={testBoxRight!}
                  fillRight={testFillRight!}
                  fillVisualRight={testFillVisualRight!}
                  boxColor="var(--series-test)"
                  boxTitle={
                    testWindowIsProjected
                      ? `Teste (projeção, ainda não iniciado): ${formatShort(projectedTestStart!)} a ${formatShort(projectedTestEnd!)}`
                      : `Teste (previsto): ${formatShort(projectedTestStart!)} a ${formatShort(projectedTestEnd!)}`
                  }
                  bandTop={TEST_BAND_TOP}
                  markerTitle={`Previsão era terminar o Teste até ${formatShort(projectedTestEnd!)}`}
                  fillCells={testFillCells}
                  dashDelayBar={dashDelayBar}
                  personName={activity.tester}
                  avatarUrl={activity.tester ? avatarUrlByPerson[activity.tester] : undefined}
                />
              )}
            </>
          ) : activity.notStarted && projectedImplWindow && showImplBar ? (
            <ProjectedQueueBar
              boxLeft={x(projectedImplWindow.start)}
              boxRight={x(projectedImplWindow.end)}
              boxTitle={`Projeção (ainda não iniciada): ${formatShort(projectedImplWindow.start)} a ${formatShort(projectedImplWindow.end)}`}
            />
          ) : activity.notStarted ? (
            <span style={{ position: 'absolute', left: 4, top: 10, fontSize: 10, color: 'var(--text-muted)' }}>
              ainda não iniciada
            </span>
          ) : (
            <span style={{ position: 'absolute', left: x(activity.startDate) + 4, top: 10, fontSize: 10, color: 'var(--text-muted)' }}>
              sem estimativa
            </span>
          )}
          {activity.legalRequirement && activity.legalDeadline && isSameMonth(activity.legalDeadline, today) && (
            <div
              title={`Data final: ${formatShort(activity.legalDeadline)} (${activity.legalRequirement})`}
              style={{
                position: 'absolute',
                left: x(activity.legalDeadline) - 1,
                top: 0,
                width: 2,
                height: '100%',
                background: 'var(--status-serious)',
              }}
            />
          )}
        </div>
      </div>

      {bugsExpanded &&
        groupBugsByArtifact(activity.bugs).map((group) => (
          <div key={String(group.key)} style={{ display: 'contents' }}>
            <BugArtifactHeader group={group} />
            {groupBugsByStatus(group.bugs).map((statusGroup) => (
              <BugStatusSection
                key={statusGroup.key}
                group={statusGroup}
                x={x}
                avatarUrlByPerson={avatarUrlByPerson}
                activityTester={activity.tester}
              />
            ))}
          </div>
        ))}
    </div>
  );
}

function normalizeStatus(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

function isResolvedBug(status: string): boolean {
  return normalizeStatus(status) === 'atendida';
}

/**
 * Quem exibir como responsável por um bug — normalmente `bug.developer` (assignee no Jira), mas
 * esse campo é só quem está responsável NO MOMENTO, e pode ser o tester da própria atividade
 * fechando/validando o chamado, não quem de fato corrigiu (caso real: COM-69476, reatribuído pra
 * Fernanda — tester de COM-67274 — enquanto quem apontou a correção foi o Patrick). Nesse caso,
 * troca pelo autor de apontamento no bug com mais horas, excluindo o tester; sem ninguém além do
 * tester tendo apontado, mantém o assignee original (melhor que mostrar "—" sem necessidade).
 */
export function resolveBugResponsible(bug: Activity['bugs'][number], activityTester: string | null): string | null {
  if (!bug.developer) return null;
  if (bug.developer !== activityTester) return bug.developer;

  const others = authorsByTypeOrderedByHours(bug.worklogEntries, 'Bug').filter((author) => author !== activityTester);
  return others[0] ?? bug.developer;
}

export interface BugArtifactGroup {
  key: 'requisito' | 'implementacao' | null;
  label: string;
  bugs: Activity['bugs'];
}

const ARTIFACT_ORDER: { key: BugArtifactGroup['key']; label: string }[] = [
  { key: 'requisito', label: 'Requisito' },
  { key: 'implementacao', label: 'Implementação' },
  { key: null, label: 'Sem artefato' },
];

/** Agrupa os bugs de uma atividade em swimlanes por artefato (Requisito/Implementação), mantendo os
 * não resolvidos primeiro dentro de cada grupo — grupos sem nenhum bug não aparecem. */
export function groupBugsByArtifact(bugs: Activity['bugs']): BugArtifactGroup[] {
  const sorted = [...bugs].sort((a, b) => Number(isResolvedBug(b.status)) - Number(isResolvedBug(a.status)));
  return ARTIFACT_ORDER.map(({ key, label }) => ({ key, label, bugs: sorted.filter((b) => b.artifact === key) })).filter(
    (group) => group.bugs.length > 0,
  );
}

export interface BugStatusGroup {
  key: 'em-andamento' | 'nao-atendida' | 'atendida';
  label: string;
  collapsedByDefault: boolean;
  bugs: Activity['bugs'];
}

const BUG_STATUS_GROUP_ORDER: { key: BugStatusGroup['key']; label: string; collapsedByDefault: boolean }[] = [
  { key: 'em-andamento', label: 'Em andamento', collapsedByDefault: false },
  { key: 'nao-atendida', label: 'Não atendida', collapsedByDefault: true },
  { key: 'atendida', label: 'Atendidos', collapsedByDefault: true },
];

function classifyBugStatus(status: string): BugStatusGroup['key'] {
  const normalized = normalizeStatus(status);
  if (normalized === 'atendida') return 'atendida';
  if (normalized === 'nao atendida') return 'nao-atendida';
  return 'em-andamento';
}

/** Subdivide os bugs de uma swimlane de artefato por status: em andamento, não atendida e
 * atendidos — só "em andamento" vem expandido por padrão; os outros dois vêm retraídos, precisa
 * expandir pra ver. */
export function groupBugsByStatus(bugs: Activity['bugs']): BugStatusGroup[] {
  return BUG_STATUS_GROUP_ORDER.map(({ key, label, collapsedByDefault }) => ({
    key,
    label,
    collapsedByDefault,
    bugs: bugs.filter((b) => classifyBugStatus(b.status) === key),
  })).filter((group) => group.bugs.length > 0);
}

function Badge({ children, color }: { children: React.ReactNode; color: string }) {
  return (
    <span
      style={{
        display: 'inline-block',
        color,
        background: `color-mix(in srgb, ${color} 16%, transparent)`,
        borderRadius: 4,
        padding: '1px 5px',
        fontSize: 9.5,
        fontWeight: 700,
        lineHeight: 1.5,
      }}
    >
      {children}
    </span>
  );
}

function BugArtifactHeader({ group }: { group: BugArtifactGroup }) {
  return (
    <div style={{ display: 'contents' }}>
      <div
        style={{
          position: 'sticky',
          left: 0,
          zIndex: 1,
          background: 'color-mix(in srgb, var(--series-bug) 12%, var(--page-plane))',
          color: 'var(--series-bug)',
          fontWeight: 700,
          fontSize: 10,
          padding: '4px 14px 4px 34px',
          borderBottom: '1px solid var(--gridline)',
          borderRight: '1px solid var(--gridline)',
        }}
      >
        {group.label} ({group.bugs.length})
      </div>
      <div style={{ background: 'color-mix(in srgb, var(--series-bug) 12%, var(--page-plane))', borderBottom: '1px solid var(--gridline)' }} />
    </div>
  );
}

function BugStatusSection({
  group,
  x,
  avatarUrlByPerson,
  activityTester,
}: {
  group: BugStatusGroup;
  x: (d: string) => number;
  avatarUrlByPerson: Record<string, string | null>;
  activityTester: string | null;
}) {
  const [expanded, setExpanded] = useState(!group.collapsedByDefault);
  const onToggle = group.collapsedByDefault ? () => setExpanded((v) => !v) : undefined;
  return (
    <div style={{ display: 'contents' }}>
      <div style={{ display: 'contents' }}>
        <div
          onClick={onToggle}
          style={{
            position: 'sticky',
            left: 0,
            zIndex: 1,
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            background: 'var(--page-plane)',
            color: 'var(--text-muted)',
            fontWeight: 700,
            fontSize: 9.5,
            padding: '3px 14px 3px 48px',
            borderBottom: '1px solid var(--gridline)',
            borderRight: '1px solid var(--gridline)',
            cursor: onToggle ? 'pointer' : 'default',
          }}
        >
          {onToggle && <span style={{ display: 'inline-block', transform: expanded ? 'rotate(90deg)' : 'none' }}>▸</span>}
          {group.label} ({group.bugs.length})
        </div>
        <div style={{ background: 'var(--page-plane)', borderBottom: '1px solid var(--gridline)' }} />
      </div>
      {expanded &&
        group.bugs.map((bug) => (
          <BugRow key={bug.key} bug={bug} x={x} avatarUrlByPerson={avatarUrlByPerson} activityTester={activityTester} />
        ))}
    </div>
  );
}

/** Rótulos de metadado de automação (ex.: /apf-contar) sem valor nenhum pra quem olha o painel —
 * nunca mostrados como badge. */
const NOISE_BUG_LABELS = new Set(['apf-autonoma', 'ia-assistida', 'ia-orquestrada']);

function BugRow({
  bug,
  x,
  avatarUrlByPerson,
  activityTester,
}: {
  bug: Activity['bugs'][number];
  x: (d: string) => number;
  avatarUrlByPerson: Record<string, string | null>;
  activityTester: string | null;
}) {
  const responsible = resolveBugResponsible(bug, activityTester);
  const isResolved = isResolvedBug(bug.status);
  const textColor = isResolved ? 'var(--status-good)' : 'var(--text-muted)';
  const visibleLabels = bug.labels.filter((label) => !NOISE_BUG_LABELS.has(label));
  return (
    <>
      <div className="timeline-row-info" style={{ position: 'sticky', left: 0, zIndex: 1, background: 'var(--page-plane)', padding: '5px 14px 5px 34px', borderBottom: '1px solid var(--gridline)', borderRight: '1px solid var(--gridline)', fontSize: 10.5, color: isResolved ? 'var(--status-good)' : 'var(--text-secondary)' }}>
        <div>
          <a
            href={bug.url}
            target="_blank"
            rel="noreferrer"
            style={{ color: textColor, fontWeight: 700, marginRight: 4, textDecoration: 'none' }}
          >
            {bug.key}
          </a>
          {bug.title}
        </div>
        <div style={{ marginTop: 2, display: 'flex', flexDirection: 'column', gap: 3 }}>
          <span style={{ color: textColor }}>
            {bug.status}
            {isResolved && ` em ${formatShort(bug.endDate)}`}
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: textColor }}>
            {responsible && <PersonAvatar name={responsible} avatarUrl={avatarUrlByPerson[responsible]} size={14} />}
            {responsible ?? '—'}
          </span>
          {visibleLabels.length > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              {visibleLabels.map((label) => {
                const info = describeBugLabel(label);
                return (
                  <Badge key={label} color={info.color}>
                    {info.text}
                  </Badge>
                );
              })}
            </div>
          )}
        </div>
      </div>
      <div className="timeline-row-bars" style={{ position: 'relative', height: 24, borderBottom: '1px solid var(--gridline)', background: 'var(--page-plane)' }}>
        <Bar left={x(bug.startDate)} right={x(bug.endDate)} color={isResolved ? 'var(--status-good)' : 'var(--series-bug)'} height={8} top={8} title={`${bug.key}: ${formatShort(bug.startDate)} a ${formatShort(bug.endDate)}`} />
      </div>
    </>
  );
}

function Bar({
  left,
  right,
  color,
  title,
  height = 16,
  top,
  minWidth = 6,
}: {
  left: number;
  right: number;
  color: string;
  title: string;
  height?: number;
  top?: number;
  minWidth?: number;
}) {
  const width = Math.max(right - left, minWidth);
  return (
    <div
      title={title}
      style={{
        position: 'absolute',
        left,
        width,
        top: top ?? (34 - height) / 2,
        height,
        background: color,
        borderRadius: 4,
      }}
    />
  );
}

/**
 * Caixa tracejada = janela estimada (fixa); preenchimento = progresso real, dia a dia conforme os
 * apontamentos (ver buildDailyFillCells), que cresce a partir do mesmo início e pode passar da
 * caixa quando atrasa — nesse caso aparece uma marca vertical no fim da caixa, indicando onde a
 * fase deveria ter terminado. `bandTop` posiciona a faixa (Implementação/Teste ficam em faixas
 * separadas dentro da linha, para não uma tampar a outra quando há apontamentos em paralelo).
 */
/** Barra tracejada "fantasma" (sem preenchimento) para a janela de Impl. projetada de uma atividade
 * ainda não iniciada que é a próxima da fila do dev — ver `projectNextQueuedWindow`. */
function ProjectedQueueBar({ boxLeft, boxRight, boxTitle }: { boxLeft: number; boxRight: number; boxTitle: string }) {
  const boxWidth = Math.max(boxRight - boxLeft, 6);
  return (
    <div
      title={boxTitle}
      style={{
        position: 'absolute',
        left: boxLeft,
        width: boxWidth,
        top: 9,
        height: 16,
        border: '1.5px dashed var(--series-impl)',
        borderRadius: 4,
        boxSizing: 'border-box',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <span style={{ fontSize: 9, fontWeight: 700, letterSpacing: 0.5, color: 'var(--series-impl)' }}>PROJEÇÃO</span>
    </div>
  );
}

const PHASE_BAR_AVATAR_SIZE = 16;

function PhaseBar({
  boxLeft,
  boxRight,
  fillRight,
  fillVisualRight,
  boxColor,
  boxTitle,
  markerTitle,
  fillCells,
  bandTop,
  dashDelayBar,
  personName,
  avatarUrl,
}: {
  boxLeft: number;
  boxRight: number;
  fillRight: number;
  /** Ponta direita de fato pintada do preenchimento — igual a `fillRight` quando a fase já está
   * concluída, mas um `dayPixelWidth` a mais quando ainda em andamento (ver o comentário de
   * `implFillVisualRight` em `ActivityRow`). Só usado pra ancorar o avatar; `fillRight` continua
   * sendo o valor usado pra detectar atraso/overrun, sem mudança de comportamento ali. */
  fillVisualRight: number;
  boxColor: string;
  boxTitle: string;
  markerTitle: string;
  fillCells: React.ReactNode;
  bandTop: number;
  dashDelayBar: boolean;
  /** Dev (barra de Implementação) ou tester (barra de Teste) dessa atividade — null quando não há
   * tester. Mostrado como avatar colado na ponta direita da barra. */
  personName: string | null;
  avatarUrl: string | null | undefined;
}) {
  const boxWidth = Math.max(boxRight - boxLeft, 6);
  const overruns = fillRight > boxRight + 1;
  const overrunDash = computeOverrunDash(boxRight, fillRight, dashDelayBar);
  // Fim visual de verdade da barra: quando o apontamento real estoura a caixa estimada
  // (`overruns`), a barra desenhada vai até `fillVisualRight`, bem além de `boxRight` — o avatar
  // precisa acompanhar essa ponta real, não a da estimativa.
  const barEnd = Math.max(boxRight, fillVisualRight);
  return (
    <>
      <div
        title={boxTitle}
        style={{
          position: 'absolute',
          left: boxLeft,
          width: boxWidth,
          top: bandTop + 3,
          height: 16,
          border: `1.5px dashed ${boxColor}`,
          borderRadius: 4,
          boxSizing: 'border-box',
          pointerEvents: overruns ? 'none' : undefined,
        }}
      />
      {fillCells}
      {personName && (
        <div
          title={personName}
          style={{ position: 'absolute', left: barEnd + 4, top: bandTop + 3 + (16 - PHASE_BAR_AVATAR_SIZE) / 2 }}
        >
          <PersonAvatar name={personName} avatarUrl={avatarUrl} size={PHASE_BAR_AVATAR_SIZE} />
        </div>
      )}
      {overruns && (
        <div
          title={markerTitle}
          style={{
            position: 'absolute',
            left: boxRight - 1,
            top: bandTop + 1,
            width: 2,
            height: PHASE_BAND_HEIGHT - 2,
            background: 'var(--status-critical)',
          }}
        />
      )}
      {overrunDash && (
        <div
          title={markerTitle}
          style={{
            position: 'absolute',
            left: overrunDash.left,
            width: overrunDash.width,
            top: bandTop + 3,
            height: 16,
            border: '1.5px dashed var(--status-critical)',
            borderRadius: 4,
            boxSizing: 'border-box',
            pointerEvents: 'none',
          }}
        />
      )}
    </>
  );
}

function StatusBadge({ activity }: { activity: Activity }) {
  if (activity.isDone) return <Tag color="var(--status-good)">✅ Concluída</Tag>;
  if (activity.notStarted) return <Tag color="var(--text-muted)">◌ Ainda não iniciada</Tag>;
  if (activity.testDone) return <Tag color="var(--status-good)">📦 Aguardando liberação</Tag>;
  if (activity.isOverdue) return <Tag color="var(--status-critical)">⚠️ Atrasada - {activity.status}</Tag>;
  return <span>{activity.status}</span>;
}

function Tag({ children, color }: { children: React.ReactNode; color: string }) {
  return <span style={{ color, fontWeight: 700, fontSize: 10 }}>{children}</span>;
}

export function FilterPill({
  label,
  active,
  onClick,
  completion,
  tooltip,
  onGearClick,
  gearTooltip,
}: {
  label: string;
  active: boolean;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  /** Concluídas/total (%) da sprint — omite a segunda linha quando não informado. */
  completion?: { doneCount: number; totalCount: number; percent: number };
  tooltip?: string;
  /** Quando informado, mostra uma engrenagem dentro da própria pill (canto superior direito) — usada
   * pra abrir a configuração daquela sprint sem disparar o clique de filtro da pill. */
  onGearClick?: (e: React.MouseEvent) => void;
  gearTooltip?: string;
}) {
  return (
    // Wrapper relativo em vez de aninhar a engrenagem DENTRO do <button> da pill — um botão dentro
    // de outro botão é HTML inválido (interactive content não pode aninhar); aqui os dois ficam
    // como irmãos, com a engrenagem posicionada por cima do canto da pill pra parecer "dentro" dela.
    <span style={{ position: 'relative', display: 'inline-flex' }}>
      <button
        onClick={onClick}
        title={tooltip}
        style={{
          padding: onGearClick ? '6px 24px 6px 14px' : '6px 14px',
          fontSize: 11.5,
          fontWeight: 700,
          color: active ? '#fff' : 'var(--text-secondary)',
          background: active ? 'var(--series-impl)' : 'var(--surface-1)',
          border: `1px solid ${active ? 'var(--series-impl)' : 'var(--baseline)'}`,
          borderRadius: 20,
          cursor: 'pointer',
          fontFamily: 'inherit',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 2,
        }}
      >
        {label}
        {completion && (
          <span style={{ fontSize: 10, fontWeight: 400, opacity: 0.85 }}>
            {completion.doneCount}/{completion.totalCount} ({completion.percent}%)
          </span>
        )}
      </button>
      {onGearClick && (
        <button
          onClick={onGearClick}
          title={gearTooltip}
          style={{
            position: 'absolute',
            top: 4,
            right: 6,
            background: 'none',
            border: 'none',
            padding: 0,
            fontSize: 11,
            lineHeight: 1,
            opacity: active ? 0.85 : 0.6,
            cursor: 'pointer',
            fontFamily: 'inherit',
          }}
        >
          ⚙️
        </button>
      )}
    </span>
  );
}

/**
 * Pill de agrupador de sprints (tipo "Aplicação"/"Extensões", configurado no popup de cada sprint).
 * Clicar na pill filtra a timeline por aquele grupo na hora (igual a clicar numa pill de sprint
 * individual — efêmero, não persiste); a seta abre/fecha o popover de marcação (checkbox por
 * sprint + "Marcar/Desmarcar todas"), que persiste (ver `onGroupSelectionChange`).
 */
export function SprintGroupPill({
  group,
  open,
  onToggleOpen,
  onClose,
  allSprintIds,
  sprintFilter,
  onGroupSelectionChange,
  onGroupClick,
  onGearClick,
  completion,
  tooltip,
}: {
  group: { type: SprintGroupType; sprints: SprintInfo[] };
  open: boolean;
  onToggleOpen: () => void;
  onClose: () => void;
  allSprintIds: string[];
  sprintFilter: string[];
  onGroupSelectionChange: (sprintIds: string[], checked: boolean) => void;
  onGroupClick: (sprintIds: string[], shiftKey: boolean) => void;
  /** Omitido quando a tela não tem configuração de sprint própria (ex.: Indicadores). */
  onGearClick?: (sprintId: string) => void;
  /** Concluídas/total (%) somando as atividades de todas as sprints do grupo — mesma info que a pill de uma sprint individual mostra. */
  completion?: { doneCount: number; totalCount: number; percent: number };
  tooltip?: string;
}) {
  const groupSprintIds = group.sprints.map((s) => s.id);
  const checkedCount = countGroupChecked(allSprintIds, sprintFilter, groupSprintIds);
  const isChecked = (sprintId: string) => sprintFilter.length === 0 || sprintFilter.includes(sprintId);
  const active = checkedCount > 0 && groupSprintIds.every((id) => isChecked(id));

  return (
    <span style={{ position: 'relative', display: 'inline-flex' }}>
      <button
        onClick={(e) => onGroupClick(groupSprintIds, e.shiftKey)}
        title={tooltip}
        style={{
          padding: '6px 30px 6px 14px',
          fontSize: 11.5,
          fontWeight: 700,
          color: active ? '#fff' : 'var(--text-secondary)',
          background: active ? 'var(--series-impl)' : 'var(--surface-1)',
          border: `1px solid ${active ? 'var(--series-impl)' : 'var(--baseline)'}`,
          borderRadius: 20,
          cursor: 'pointer',
          fontFamily: 'inherit',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 2,
        }}
      >
        {SPRINT_GROUP_LABELS[group.type]} ({checkedCount}/{groupSprintIds.length})
        {completion && (
          <span style={{ fontSize: 10, fontWeight: 400, opacity: 0.85 }}>
            {completion.doneCount}/{completion.totalCount} ({completion.percent}%)
          </span>
        )}
      </button>
      <button
        onClick={(e) => {
          e.stopPropagation();
          onToggleOpen();
        }}
        title={open ? 'Fechar seleção de sprints' : 'Selecionar sprints do grupo'}
        style={{
          position: 'absolute',
          top: 0,
          right: 0,
          bottom: 0,
          width: 24,
          zIndex: 21,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'none',
          border: 'none',
          padding: 0,
          fontSize: 9,
          color: active ? '#fff' : 'var(--text-secondary)',
          cursor: 'pointer',
          fontFamily: 'inherit',
        }}
      >
        {open ? '▲' : '▼'}
      </button>
      {open && (
        <>
          <div style={{ position: 'fixed', inset: 0, zIndex: 20 }} onClick={onClose} />
          <div
            style={{
              position: 'absolute',
              top: '100%',
              left: 0,
              marginTop: 6,
              zIndex: 21,
              minWidth: 240,
              background: 'var(--surface-1)',
              border: '1px solid var(--border)',
              borderRadius: 10,
              boxShadow: '0 4px 16px rgba(0,0,0,0.25)',
              padding: 10,
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', gap: 8 }}>
              <button style={groupActionButtonStyle} onClick={() => onGroupSelectionChange(groupSprintIds, true)}>
                Marcar todas
              </button>
              <button style={groupActionButtonStyle} onClick={() => onGroupSelectionChange(groupSprintIds, false)}>
                Desmarcar todas
              </button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {group.sprints.map((s) => (
                <div key={s.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
                  <input
                    type="checkbox"
                    checked={isChecked(s.id)}
                    onChange={(e) => onGroupSelectionChange([s.id], e.target.checked)}
                  />
                  <span style={{ flex: 1, color: 'var(--text-primary)' }}>{s.name}</span>
                  {onGearClick && (
                    <button
                      onClick={() => onGearClick(s.id)}
                      title={`Configurar horas/PF e prazos de "${s.name}"`}
                      style={{ background: 'none', border: 'none', padding: 0, fontSize: 11, cursor: 'pointer', opacity: 0.7 }}
                    >
                      ⚙️
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </span>
  );
}

const groupActionButtonStyle: React.CSSProperties = {
  flex: 1,
  padding: '5px 8px',
  fontSize: 11,
  fontWeight: 600,
  color: 'var(--text-secondary)',
  background: 'var(--page-plane)',
  border: '1px solid var(--baseline)',
  borderRadius: 6,
  cursor: 'pointer',
  fontFamily: 'inherit',
};

function SwitchPill({ active, onClick, label, title }: { active: boolean; onClick: () => void; label: string; title?: string }) {
  return (
    <button
      onClick={onClick}
      title={title}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: 0,
        fontSize: 11.5,
        fontWeight: 700,
        color: active ? 'var(--series-impl)' : 'var(--text-secondary)',
        background: 'none',
        border: 'none',
        cursor: 'pointer',
        fontFamily: 'inherit',
      }}
    >
      <span
        style={{
          position: 'relative',
          width: 28,
          height: 16,
          borderRadius: 10,
          background: active ? 'var(--series-impl)' : 'var(--baseline)',
          transition: 'background 0.15s',
          flexShrink: 0,
        }}
      >
        <span
          style={{
            position: 'absolute',
            top: 2,
            left: active ? 14 : 2,
            width: 12,
            height: 12,
            borderRadius: '50%',
            background: '#fff',
            transition: 'left 0.15s',
          }}
        />
      </span>
      {label}
    </button>
  );
}

function EmptyState({ searchQuery, onClearSearch }: { searchQuery: string; onClearSearch: () => void }) {
  return (
    <div
      style={{
        padding: '48px 24px',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 6,
        textAlign: 'center',
      }}
    >
      <div style={{ fontSize: 32 }}>🔍</div>
      <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-primary)' }}>
        {searchQuery ? `Nenhuma tarefa encontrada para "${searchQuery}"` : 'Nenhuma tarefa encontrada'}
      </div>
      <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
        {searchQuery ? 'Tente outro termo ou troque o filtro de sprint.' : 'Troque o filtro de sprint para ver outras atividades.'}
      </div>
      {searchQuery && (
        <button onClick={onClearSearch} style={{ ...toggleButtonStyle, marginTop: 6 }}>
          Limpar busca
        </button>
      )}
    </div>
  );
}

function Legend({
  phaseFilter,
  onPhaseFilterClick,
  bugFilterActive,
  onBugFilterClick,
  atrasoFilterActive,
  onAtrasoFilterClick,
  addedLateFilterActive,
  onAddedLateFilterClick,
  earlyDeliveryFilterActive,
  onEarlyDeliveryFilterClick,
}: {
  phaseFilter: 'impl' | 'test' | null;
  onPhaseFilterClick: (phase: 'impl' | 'test') => void;
  bugFilterActive: boolean;
  onBugFilterClick: () => void;
  atrasoFilterActive: boolean;
  onAtrasoFilterClick: () => void;
  addedLateFilterActive: boolean;
  onAddedLateFilterClick: () => void;
  earlyDeliveryFilterActive: boolean;
  onEarlyDeliveryFilterClick: () => void;
}) {
  const items: { color: string; label: string; active: boolean; onClick?: () => void }[] = [
    { color: 'var(--series-impl)', label: 'Implementação', active: phaseFilter === 'impl', onClick: () => onPhaseFilterClick('impl') },
    { color: 'var(--series-test)', label: 'Teste', active: phaseFilter === 'test', onClick: () => onPhaseFilterClick('test') },
    { color: 'var(--status-good)', label: 'Concluída', active: false },
    { color: 'var(--status-critical)', label: 'Atraso', active: atrasoFilterActive, onClick: onAtrasoFilterClick },
    { color: 'var(--series-bug)', label: 'Bug', active: bugFilterActive, onClick: onBugFilterClick },
    { color: 'var(--status-warning)', label: 'Adicionada', active: addedLateFilterActive, onClick: onAddedLateFilterClick },
    { color: 'var(--status-good)', label: 'Entrega antecipada', active: earlyDeliveryFilterActive, onClick: onEarlyDeliveryFilterClick },
  ];
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', fontSize: 11.5, marginBottom: 14 }}>
      {items.map(({ color, label, active, onClick }) => (
        <span
          key={label}
          onClick={onClick}
          title={onClick ? (active ? `Clique para remover o filtro "${label}"` : `Clique para filtrar por "${label}"`) : undefined}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            padding: '3px 10px 3px 6px',
            borderRadius: 20,
            border: `1px solid ${active ? color : 'transparent'}`,
            background: active ? `color-mix(in srgb, ${color} 16%, transparent)` : 'transparent',
            color: active ? color : 'var(--text-secondary)',
            fontWeight: active ? 700 : 400,
            cursor: onClick ? 'pointer' : 'default',
          }}
        >
          <span style={{ width: 12, height: 12, borderRadius: 3, background: color, display: 'inline-block', flexShrink: 0 }} />
          {label}
        </span>
      ))}
    </div>
  );
}

/** Botão "Minhas tarefas", ao lado da legenda — mesmo funcionamento de toggle dos itens da legenda
 * (ex.: "Adicionada"), mas sem cor de categoria própria: filtra o board pelas atividades cujo dev é
 * o usuário autenticado no Jira. Desabilitado quando não foi possível descobrir esse usuário. */
function MyTasksFilterButton({ active, disabled, onClick }: { active: boolean; disabled: boolean; onClick: () => void }) {
  return (
    <span
      onClick={disabled ? undefined : onClick}
      title={
        disabled
          ? 'Não foi possível identificar o usuário atual no Jira.'
          : active
            ? 'Clique para remover o filtro "Minhas tarefas"'
            : 'Clique para mostrar só as suas tarefas'
      }
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        padding: '3px 10px',
        borderRadius: 20,
        border: `1px solid ${active ? 'var(--series-impl)' : 'var(--gridline)'}`,
        background: active ? 'color-mix(in srgb, var(--series-impl) 16%, transparent)' : 'transparent',
        color: disabled ? 'var(--text-muted)' : active ? 'var(--series-impl)' : 'var(--text-secondary)',
        fontWeight: active ? 700 : 400,
        fontSize: 11.5,
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? 0.5 : 1,
        marginBottom: 14,
      }}
    >
      Minhas tarefas
    </span>
  );
}

// Nomes em que exibir apenas o primeiro nome gera ambiguidade com outra pessoa.
const LAST_NAME_OVERRIDES = new Set(['Rafael Pauli']);

function firstName(fullName: string): string {
  const parts = fullName.split(' ');
  if (LAST_NAME_OVERRIDES.has(fullName)) return parts[parts.length - 1];
  return parts[0];
}

/** Converte horas decimais para "Xh" ou "XhMM" — não existe "137,7h", só 137h42min. */
export function formatHoursMinutes(hours: number): string {
  const totalMinutes = Math.round(hours * 60);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return m === 0 ? `${h}h` : `${h}h${String(m).padStart(2, '0')}`;
}

/** "Apontado / Previsto" — '—' de cada lado quando não há dado (sem subtarefa ainda / sem estimativa). */
export function formatHoursPair(logged: number | null, estimated: number | null): string {
  if (logged === null && estimated === null) return '—';
  return `${logged !== null ? formatHoursMinutes(logged) : '—'} / ${estimated !== null ? formatHoursMinutes(estimated) : '—'}`;
}

/** Lista todos os apontamentos (Implementação + Teste) da atividade, para o tooltip do nome da tarefa. */
function worklogTooltip(entries: Activity['worklogEntries']): string | undefined {
  if (entries.length === 0) return undefined;
  const lines = entries.map((e) => `[${e.subtaskType}] ${formatShort(e.date)} · ${e.author} · ${formatHoursMinutes(e.hours)}`);
  return `Apontamentos:\n${lines.join('\n')}`;
}

const HOURS_PAIR_TITLE =
  'Apontado (worklog da subtarefa) / Previsto (a partir do PF e das horas por PF configuradas). Entre parênteses, o % consumido (apontado sobre previsto) — atualiza dia a dia, não precisa a tarefa terminar.';

/** Verde se a fase (já atendida) levou menos horas que o previsto; vermelho se levou mais; null se não dá pra comparar. */
function hoursCheckColor(done: boolean, logged: number | null, estimated: number | null): string | null {
  if (!done || logged === null || estimated === null) return null;
  return logged <= estimated ? 'var(--status-good)' : 'var(--status-critical)';
}

/** % do previsto já consumido (apontado / previsto) — "vivo", disponível desde o primeiro apontamento, não só quando a fase termina. Null sem apontamento ou sem previsto pra comparar. */
export function formatConsumedPercent(logged: number | null, estimated: number | null): string | null {
  if (logged === null || estimated === null || estimated <= 0) return null;
  return `${Math.round((logged / estimated) * 100)}%`;
}

function HoursWithCheck({ logged, estimated, indicator }: { logged: number | null; estimated: number | null; indicator: React.ReactNode }) {
  const consumedPercent = formatConsumedPercent(logged, estimated);
  return (
    <>
      {formatHoursPair(logged, estimated)}
      {consumedPercent && (
        <span style={{ marginLeft: 4, color: 'var(--text-muted)', fontWeight: 400 }}>({consumedPercent})</span>
      )}
      {indicator}
    </>
  );
}

function checkIndicator(color: string | null, title: string): React.ReactNode {
  if (!color) return null;
  return (
    <span style={{ color, marginLeft: 4, fontWeight: 700 }} title={title}>
      ✓
    </span>
  );
}

function SideList({
  activity,
  avatarUrlByPerson,
  developerRoles,
}: {
  activity: Activity;
  avatarUrlByPerson: Record<string, string | null>;
  developerRoles: Record<string, 'dev' | 'tester'>;
}) {
  const [worklogModal, setWorklogModal] = useState<{ title: string; entries: WorklogEntry[] } | null>(null);
  const assertividadeTitle =
    activity.assertividadePercent !== null
      ? 'Horas apontadas (Implementação + Teste) dividido pelas horas estimadas (PF × horas/PF). 100% = estimativa bateu exatamente com o apontado; abaixo de 100% superestimamos, acima subestimamos.'
      : undefined;
  const assertividadeComBugsTitle =
    'Mesma % de Assertividade, somando também as horas apontadas em bugs — esforço real total, incluindo correções fora da estimativa original.';
  const implCheckColor = hoursCheckColor(activity.implDone, activity.implLoggedHours, activity.implEstimatedHours);
  const testCheckColor = hoursCheckColor(activity.testDone, activity.testLoggedHours, activity.testEstimatedHours);
  // Quem de fato apontou hora na subtarefa — pode ser mais de uma pessoa (pareamento, ajuda
  // pontual), diferente do "Dev"/"Tester" titular da atividade mostrado acima.
  const implEntries = activity.worklogEntries.filter((e) => e.subtaskType === 'Implementação');
  const testEntries = activity.worklogEntries.filter((e) => e.subtaskType === 'Teste');
  // Mesmo critério de `splitBugWorklogHoursByRole` no servidor: apontamento em bug classificado por
  // quem apontou ter papel de dev ou de tester na sprint (inferido pelas subtarefas de
  // Implementação/Teste que cada um assume) — não por quem é o "Dev"/"Tester" titular desta story.
  const implBugEntries = activity.worklogEntries.filter((e) => e.subtaskType === 'Bug' && developerRoles[e.author] === 'dev');
  const testBugEntries = activity.worklogEntries.filter((e) => e.subtaskType === 'Bug' && developerRoles[e.author] === 'tester');
  const implAuthors = authorsByTypeOrderedByHours(implEntries, 'Implementação');
  const testAuthors = authorsByTypeOrderedByHours(testEntries, 'Teste');
  const items: [string, React.ReactNode, string?, React.ReactNode?, (() => void)?][] = [
    ['PF', activity.storyPoints !== null ? String(activity.storyPoints) : '—'],
    ['PO', activity.requester ? firstName(activity.requester) : '—'],
    ['Dev', firstName(activity.developer)],
    ['Tester', activity.tester ? firstName(activity.tester) : '—'],
    [
      'Impl. (h)',
      <HoursWithCheck logged={activity.implLoggedHours} estimated={activity.implEstimatedHours} indicator={checkIndicator(implCheckColor, 'Implementação atendida')} />,
      HOURS_PAIR_TITLE,
      <AvatarStack names={implAuthors} avatarUrlByPerson={avatarUrlByPerson} />,
      implEntries.length > 0 ? () => setWorklogModal({ title: 'Implementação', entries: implEntries }) : undefined,
    ],
    [
      'Teste (h)',
      <HoursWithCheck logged={activity.testLoggedHours} estimated={activity.testEstimatedHours} indicator={checkIndicator(testCheckColor, 'Teste atendido')} />,
      HOURS_PAIR_TITLE,
      <AvatarStack names={testAuthors} avatarUrlByPerson={avatarUrlByPerson} />,
      testEntries.length > 0 ? () => setWorklogModal({ title: 'Teste', entries: testEntries }) : undefined,
    ],
    ...(activity.bugsLoggedHours !== null
      ? ([
          [
            'Impl Bugs (h)',
            formatHoursMinutes(activity.implBugsLoggedHours ?? 0),
            'Apontamentos em bugs feitos por quem tem papel de dev na sprint (inferido pelas subtarefas de Implementação/Teste que cada um assume).',
            <AvatarStack names={authorsByTypeOrderedByHours(implBugEntries, 'Bug')} avatarUrlByPerson={avatarUrlByPerson} />,
            implBugEntries.length > 0 ? () => setWorklogModal({ title: 'Bugs (Implementação)', entries: implBugEntries }) : undefined,
          ] as [string, React.ReactNode, string?, React.ReactNode?, (() => void)?],
          [
            'Teste Bugs (h)',
            formatHoursMinutes(activity.testBugsLoggedHours ?? 0),
            'Apontamentos em bugs feitos por quem tem papel de tester na sprint (inferido pelas subtarefas de Implementação/Teste que cada um assume).',
            <AvatarStack names={authorsByTypeOrderedByHours(testBugEntries, 'Bug')} avatarUrlByPerson={avatarUrlByPerson} />,
            testBugEntries.length > 0 ? () => setWorklogModal({ title: 'Bugs (Teste)', entries: testBugEntries }) : undefined,
          ] as [string, React.ReactNode, string?, React.ReactNode?, (() => void)?],
        ])
      : []),
    ['Assert.', activity.assertividadePercent !== null ? `${Math.round(activity.assertividadePercent)}%` : '—', assertividadeTitle],
    ...(activity.bugs.length > 0
      ? ([
          [
            'Assert. c/ bugs',
            activity.assertividadeComBugsPercent !== null ? `${Math.round(activity.assertividadeComBugsPercent)}%` : '—',
            assertividadeComBugsTitle,
          ] as [string, React.ReactNode, string?, React.ReactNode?, (() => void)?],
        ])
      : []),
  ];
  return (
    <>
      <dl style={{ width: 230, flexShrink: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 2, fontSize: 10.5, color: 'var(--text-secondary)' }}>
        {items.map(([label, value, title, avatarGroup, onOpen]) => (
          <div key={label} title={title} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4, cursor: title ? 'help' : undefined }}>
            <dt
              onClick={onOpen}
              style={{
                margin: 0,
                color: 'var(--text-muted)',
                flexShrink: 0,
                cursor: onOpen ? 'pointer' : undefined,
                textDecoration: onOpen ? 'underline' : undefined,
                textDecorationStyle: 'dotted',
              }}
            >
              {label}:
            </dt>
            <dd style={{ margin: 0, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{value}</dd>
            {avatarGroup}
          </div>
        ))}
      </dl>
      {worklogModal && (
        <WorklogModal
          activity={activity}
          title={worklogModal.title}
          entries={worklogModal.entries}
          avatarUrlByPerson={avatarUrlByPerson}
          onClose={() => setWorklogModal(null)}
        />
      )}
    </>
  );
}

const toggleButtonStyle: React.CSSProperties = {
  background: 'var(--page-plane)',
  color: 'var(--text-secondary)',
  fontWeight: 700,
  fontSize: 10,
  padding: '2px 8px',
  borderRadius: 20,
  border: '1px solid var(--baseline)',
  cursor: 'pointer',
  fontFamily: 'inherit',
};

/** A própria data, se já for dia útil, senão o próximo dia útil — usada como "o mais cedo possível a partir de hoje". */
function ceilToBusinessDay(dateISO: string): string {
  let cursor = dateISO;
  while (!isBusinessDay(cursor)) cursor = addDays(cursor, 1);
  return cursor;
}

/** O próximo dia útil, estritamente depois da data informada (nunca a própria data). */
function nextBusinessDay(dateISO: string): string {
  return ceilToBusinessDay(addDays(dateISO, 1));
}

function addBusinessDays(dateISO: string, count: number): string {
  let cursor = dateISO;
  let added = 0;
  while (added < count) {
    cursor = addDays(cursor, 1);
    if (isBusinessDay(cursor)) added++;
  }
  return cursor;
}

function countBusinessDaysInclusive(startISO: string, endISO: string): number {
  let count = 0;
  let cursor = startISO;
  while (cursor <= endISO) {
    if (isBusinessDay(cursor)) count++;
    cursor = addDays(cursor, 1);
  }
  return count;
}

/**
 * Teste sem nenhum apontamento real ainda e a janela prevista já ficou no passado: reprojeta o
 * início pra frente, preservando a mesma duração em dias úteis — só para exibição, não mexe em
 * prazo/KPIs. O "mais cedo possível" depende de a Implementação já estar concluída: se estiver
 * (só falta o Teste começar), o Teste pode começar HOJE; se a Implementação ainda está aberta
 * (atrasada), o Teste só poderia começar a partir de AMANHÃ, já que hoje ainda é dia de
 * Implementação. Sempre pulando fim de semana/feriado.
 */
export function projectTestWindow({
  testWindow,
  testHasRealProgress,
  implPhaseDone,
  today,
}: {
  testWindow: TimelineWindow | null;
  testHasRealProgress: boolean;
  implPhaseDone: boolean;
  today: string;
}): TimelineWindow | null {
  if (!testWindow) return null;
  if (testHasRealProgress) return testWindow;
  const earliestStart = implPhaseDone ? ceilToBusinessDay(today) : nextBusinessDay(today);
  if (earliestStart <= testWindow.start) return testWindow;
  const durationDays = countBusinessDaysInclusive(testWindow.start, testWindow.end);
  return { start: earliestStart, end: addBusinessDays(earliestStart, durationDays - 1) };
}

/** Quem apontou hora num tipo de subtarefa (Implementação/Teste/Bug), sem repetir — ordenado pelo
 * total de horas apontadas naquele tipo, do maior pro menor (quem contribuiu mais aparece primeiro
 * no grupo de avatares). */
export function authorsByTypeOrderedByHours(entries: WorklogEntry[], type: WorklogEntry['subtaskType']): string[] {
  const hoursByAuthor = new Map<string, number>();
  for (const entry of entries) {
    if (entry.subtaskType !== type) continue;
    hoursByAuthor.set(entry.author, (hoursByAuthor.get(entry.author) ?? 0) + entry.hours);
  }
  return [...hoursByAuthor.entries()].sort((a, b) => b[1] - a[1]).map(([author]) => author);
}

/** Data do apontamento mais recente de um tipo de subtarefa (Implementação/Teste/Bug), ou null se não houver nenhum. */
export function lastWorklogDate(entries: WorklogEntry[], type: WorklogEntry['subtaskType']): string | null {
  let last: string | null = null;
  for (const entry of entries) {
    if (entry.subtaskType === type && (last === null || entry.date > last)) {
      last = entry.date;
    }
  }
  return last;
}

export function formatShort(iso: string): string {
  const [, m, d] = iso.split('-');
  return `${d}/${m}`;
}

/** Compara apenas ano+mês (YYYY-MM) de duas datas ISO — usado pra decidir se a Data final de uma
 * exigência legal cai no mês corrente (marca na raia) ou não (mostra só o texto ao lado do badge). */
export function isSameMonth(a: string, b: string): boolean {
  return a.slice(0, 7) === b.slice(0, 7);
}

export function formatFullDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

export interface DeadlineRuler {
  key: string;
  label: string;
  date: string;
  color: string;
  pulse: boolean;
  display: 'bar' | 'badge';
  /** Texto curto exibido no badge embaixo do dia. Vazio quando display === 'bar'. */
  badgeText: string;
}

/** Réguas de prazo exibidas na timeline quando "Mostrar deadlines" está ligado — uma por sprint em
 * escopo (as selecionadas no filtro, ou todas quando nenhuma está selecionada) que tenha a própria
 * configuração salva; sprints sem configuração não contribuem réguas. O nome da sprint só entra no
 * rótulo quando há mais de uma sprint em escopo (evita redundância no caso comum de 1 só). */
export function resolveDeadlineRulers(
  deadlinesActive: boolean,
  sprintSettingsById: Record<string, SprintSettings>,
  sprintFilter: string[],
  sprints: SprintInfo[],
): DeadlineRuler[] {
  if (!deadlinesActive) return [];

  const inScopeSprints = sprintFilter.length === 0 ? sprints : sprints.filter((s) => sprintFilter.includes(s.id));
  const showSprintName = inScopeSprints.length > 1;

  const rulers: DeadlineRuler[] = [];
  for (const sprint of inScopeSprints) {
    const settings = sprintSettingsById[sprint.id];
    if (!settings) continue;
    const suffix = showSprintName ? ` (${sprint.name})` : '';

    if (settings.lastPublishDay) {
      rulers.push({
        key: `lastPublishDay-${sprint.id}`,
        label: `Último dia implementação${suffix}`,
        date: settings.lastPublishDay,
        color: 'var(--text-muted)',
        pulse: false,
        display: 'badge',
        badgeText: 'ddl imp',
      });
    }
    if (settings.lastTestDay) {
      rulers.push({
        key: `lastTestDay-${sprint.id}`,
        label: `Último dia de testes${suffix}`,
        date: settings.lastTestDay,
        color: 'var(--series-test)',
        pulse: false,
        display: 'badge',
        badgeText: 'ddl qa',
      });
    }
    if (settings.publishDay) {
      rulers.push({
        key: `publishDay-${sprint.id}`,
        label: `Dia da publicação${suffix}`,
        date: settings.publishDay,
        color: 'var(--status-critical)',
        pulse: false,
        display: 'badge',
        badgeText: 'deploy',
      });
    }
  }

  if (sprintFilter.length === 1) {
    const sprint = sprints.find((s) => s.id === sprintFilter[0]);
    if (sprint) {
      rulers.push({
        key: 'sprintEnd',
        label: `Fim da sprint "${sprint.name}"`,
        date: sprint.endDate,
        color: 'var(--status-good)',
        pulse: true,
        display: 'bar',
        badgeText: '',
      });
    }
  }

  return rulers;
}

/**
 * Agrupa as réguas em modo "badge" pelo dia útil visível em que devem aparecer — a mesma
 * lógica de "cair num fim de semana/feriado, avança pro próximo dia útil" usada por `x()`, mas
 * devolvendo a data em vez de um pixel, para posicionar o badge sob a coluna certa do cabeçalho.
 */
export function groupDeadlineBadges(
  rulers: DeadlineRuler[],
  dayIndexByDate: Map<string, number>,
): { date: string; badges: DeadlineRuler[] }[] {
  const groups = new Map<string, DeadlineRuler[]>();
  for (const ruler of rulers) {
    if (ruler.display !== 'badge') continue;
    const visibleDate = resolveVisibleDate(ruler.date, dayIndexByDate);
    if (visibleDate === null) continue;
    const arr = groups.get(visibleDate) ?? [];
    arr.push(ruler);
    groups.set(visibleDate, arr);
  }
  return [...groups.entries()].map(([date, badges]) => ({ date, badges }));
}

/** Avança até o próximo dia útil visível no eixo (fim de semana/feriado caem no dia útil seguinte). */
function resolveVisibleDate(dateISO: string, dayIndexByDate: Map<string, number>): string | null {
  if (dayIndexByDate.has(dateISO)) return dateISO;
  let cursor = dateISO;
  for (let i = 0; i < 14; i++) {
    cursor = addDays(cursor, 1);
    if (dayIndexByDate.has(cursor)) return cursor;
  }
  return null;
}

function maxDateStr(a: string, b: string): string {
  return a > b ? a : b;
}

/**
 * Fim do preenchimento da barra de Implementação: uma vez que a fase está concluída, para no
 * último apontamento real dela — não em "hoje", senão a barra continuaria crescendo mesmo depois
 * que o trabalho já acabou, só porque o Teste ainda não começou. Enquanto ainda está em andamento,
 * continua crescendo até hoje (ou até o início real do Teste / a entrega, o que vier primeiro).
 */
export function computeImplFillEndDate({
  implWindow,
  implPhaseDone,
  lastImplWorklogDate,
  firstTestWorklogDate,
  isDone,
  deliveredDate,
  today,
}: {
  implWindow: TimelineWindow | null;
  implPhaseDone: boolean;
  lastImplWorklogDate: string | null;
  firstTestWorklogDate: string | null;
  isDone: boolean;
  deliveredDate: string | null;
  today: string;
}): string | null {
  if (!implWindow) return null;
  const candidate = implPhaseDone
    ? (lastImplWorklogDate ?? implWindow.start)
    : (firstTestWorklogDate ?? (isDone && deliveredDate ? deliveredDate : today));
  return maxDateStr(candidate, implWindow.start);
}

/**
 * Faixa de preenchimento da barra de Teste. Quando a subtarefa de Teste é dada como "Atendida" sem
 * NENHUMA hora realmente apontada (ninguém logou tempo nela), não há como saber quando o trabalho
 * aconteceu de fato — em vez de desenhar um bloco enorme do início previsto (semanas atrás) até a
 * entrega, como se aquele período todo fosse teste, colapsa num único ponto na data de entrega (um
 * traço mínimo), do mesmo jeito que a Implementação já faz quando está concluída sem apontamento.
 */
export function computeTestFillRange({
  testWindow,
  firstTestWorklogDate,
  testHasLoggedHours,
  testPhaseDone,
  isDone,
  testDone,
  deliveredDate,
  today,
}: {
  testWindow: TimelineWindow | null;
  firstTestWorklogDate: string | null;
  testHasLoggedHours: boolean;
  testPhaseDone: boolean;
  isDone: boolean;
  testDone: boolean;
  deliveredDate: string | null;
  today: string;
}): TimelineWindow | null {
  const testHasRealProgress = testHasLoggedHours || testDone;
  if (!testHasRealProgress) {
    const start = testWindow?.start ?? null;
    return start ? { start, end: start } : null;
  }
  if (testHasLoggedHours) {
    const start = firstTestWorklogDate ?? testWindow?.start ?? null;
    if (!start) return null;
    const end = (isDone || testDone) && deliveredDate ? deliveredDate : today;
    return { start, end };
  }
  const anchor = deliveredDate ?? testWindow?.start ?? null;
  return anchor ? { start: anchor, end: anchor } : null;
}

/**
 * Soma os apontamentos por dia, separados em Implementação/Teste. Apontamentos em Bug ficam de
 * fora — contam à parte, no campo "Bugs (h)", não inflam mais o preenchimento das barras de
 * Implementação/Teste.
 */
export function computeDailyHours(activity: Activity): { implHoursByDate: Map<string, number>; testHoursByDate: Map<string, number> } {
  const implHoursByDate = new Map<string, number>();
  const testHoursByDate = new Map<string, number>();
  for (const entry of activity.worklogEntries) {
    if (entry.subtaskType !== 'Implementação' && entry.subtaskType !== 'Teste') continue;
    const bucket = entry.subtaskType === 'Implementação' ? implHoursByDate : testHoursByDate;
    bucket.set(entry.date, (bucket.get(entry.date) ?? 0) + entry.hours);
  }
  return { implHoursByDate, testHoursByDate };
}

/** Fração do dia (0 a 1) coberta pelas horas apontadas, dado o tamanho da jornada configurada. */
export function dayFillRatio(hours: number, hoursPerDay: number): number {
  return hoursPerDay > 0 ? Math.min(1, hours / hoursPerDay) : hours > 0 ? 1 : 0;
}

/** Bloco sólido único (sem quebra por dia) — usado quando o dia a dia deixou de ser relevante. */
function renderSimpleFill(left: number, right: number, color: string, title: string, top: number): React.ReactNode {
  const width = right - left;
  // Início e fim no mesmo dia (ex.: Implementação e Teste começaram no mesmo dia) ainda precisam
  // aparecer como um traço mínimo — só não desenha se a fase nem chegou a existir (largura negativa
  // não deveria acontecer, mas por segurança).
  if (width < 0) return null;
  return <div title={title} style={{ position: 'absolute', left, width: Math.max(width, 3), top, height: 10, background: color, borderRadius: 3 }} />;
}

/**
 * Monta o preenchimento da barra dia a dia (só dias úteis, incluindo hoje), como uma mini barra de
 * progresso por dia: cada dia vale 100% da jornada configurada (hoursPerDay), e a LARGURA
 * preenchida (não a opacidade) é proporcional ao apontado naquele dia — dia sem nenhum apontamento
 * fica só com o contorno tracejado (0% preenchido). O hover mostra a data e, quando o gap é menor
 * que 1 dia (apontamento parcial), quantas horas faltaram.
 */
function buildDailyFillCells({
  startDate,
  endDate,
  hoursByDate,
  hoursPerDay,
  x,
  dayPixelWidth,
  color,
  top,
}: {
  startDate: string;
  endDate: string;
  hoursByDate: Map<string, number>;
  hoursPerDay: number;
  x: (d: string) => number;
  dayPixelWidth: number;
  color: string;
  top: number;
}): React.ReactNode[] {
  const cells: React.ReactNode[] = [];
  let cursor = startDate;
  while (cursor <= endDate) {
    if (isBusinessDay(cursor)) {
      const hours = hoursByDate.get(cursor) ?? 0;
      const isGap = hours <= 0;
      const ratio = dayFillRatio(hours, hoursPerDay);
      const isFull = ratio >= 1;
      const gapHours = Math.max(0, hoursPerDay - hours);
      const title = isGap
        ? `Sem apontamento em ${formatShort(cursor)}`
        : isFull
          ? `${formatHoursMinutes(hours)} apontadas em ${formatShort(cursor)}`
          : `${formatHoursMinutes(hours)} apontadas em ${formatShort(cursor)} (gap de ${formatHoursMinutes(gapHours)})`;
      const innerWidth = Math.max(0, dayPixelWidth - 2);
      cells.push(
        <div key={cursor} title={title} style={{ position: 'absolute', left: x(cursor), width: dayPixelWidth, top, height: 10 }}>
          {isFull ? (
            <div style={{ position: 'absolute', inset: 0, margin: '0 1px', borderRadius: 3, boxSizing: 'border-box', background: color }} />
          ) : (
            <>
              <div style={{ position: 'absolute', inset: 0, margin: '0 1px', borderRadius: 3, boxSizing: 'border-box', border: `1.5px dashed ${color}` }} />
              {ratio > 0 && (
                <div style={{ position: 'absolute', top: 1, bottom: 1, left: 1, width: ratio * innerWidth, borderRadius: 2, background: color }} />
              )}
            </>
          )}
        </div>,
      );
    }
    cursor = addDays(cursor, 1);
  }
  return cells;
}

interface DayInfo {
  date: string;
  index: number;
  dayOfMonth: string;
  isMonthStart: boolean;
  isCurrentMonth: boolean;
  monthLabel: string;
}

/** Lista apenas os dias úteis (sem fins de semana nem feriados) entre minDate e maxDate. */
function buildDayList(minDate: string, maxDate: string, todayISO: string): DayInfo[] {
  const days: DayInfo[] = [];
  const currentMonthKey = todayISO.slice(0, 7);
  let prevMonthKey: string | null = null;
  let index = 0;
  let cursor = minDate;
  while (cursor <= maxDate) {
    if (isBusinessDay(cursor)) {
      const [, month, dayOfMonth] = cursor.split('-');
      const monthKey = cursor.slice(0, 7);
      days.push({
        date: cursor,
        index,
        dayOfMonth,
        isMonthStart: monthKey !== prevMonthKey,
        isCurrentMonth: monthKey === currentMonthKey,
        monthLabel: MONTH_ABBREV[Number(month) - 1],
      });
      prevMonthKey = monthKey;
      index++;
    }
    cursor = addDays(cursor, 1);
  }
  return days;
}

/**
 * Domínio real: do início mais antigo (incluindo atividades herdadas) até a
 * previsão mais distante ou hoje. Como a escala agora é em pixels fixos por
 * dia (com rolagem horizontal), um período longo não esmaga as barras atuais
 * — o scroll inicial já foca em torno de hoje (ver useEffect no componente).
 */
function computeDomain(
  activities: Activity[],
  sprints: SprintInfo[],
  today: string,
  extraDates: string[] = [],
): { minDate: string; maxDate: string } {
  const dates: string[] = [today, ...sprints.flatMap((s) => [s.startDate, s.endDate]), ...extraDates];
  for (const a of activities) {
    // Sem subtarefa de Implementação ainda, `startDate` é só a data de criação da story — não é
    // um início real e não deve esticar o período exibido no eixo de dias.
    if (!a.notStarted) dates.push(a.startDate);
    if (a.testWindow) dates.push(a.testWindow.end);
    if (a.dueDate) dates.push(a.dueDate);
  }
  dates.sort();
  return { minDate: dates[0], maxDate: dates[dates.length - 1] };
}

function groupByDeveloper(activities: Activity[]): [string, Activity[]][] {
  const map = new Map<string, Activity[]>();
  for (const a of activities) {
    const list = map.get(a.developer) ?? [];
    list.push(a);
    map.set(a.developer, list);
  }
  // Concluídas primeiro, depois por data de início, e as ainda não iniciadas sempre por último
  // (não têm um início real para ordenar) — dentro de cada desenvolvedor.
  for (const list of map.values()) {
    list.sort(
      (a, b) =>
        Number(a.notStarted) - Number(b.notStarted) ||
        Number(b.isDone) - Number(a.isDone) ||
        a.startDate.localeCompare(b.startDate),
    );
  }
  return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
}

/**
 * A fila de atividades "Ainda não iniciada" de um dev (entre todas as sprints dele), já ordenada: a
 * primeira é a próxima a rodar. Ordem FIFO simples por `createdDate` (quem foi criada primeiro é a
 * próxima). Em caso de empate (comum — várias stories criadas no mesmo dia), mantém a ordem em que as
 * atividades chegaram no array (sort é estável) — essa é a mesma ordem já exibida nas linhas do board
 * (`fetchBoardData.ts` ordena por dev + título), então a barra projetada de cada uma bate com a
 * posição que o usuário já vê na tela.
 *
 * Havia uma regra de "pulou a fila" (empurrar pro fim uma atividade antiga quando o dev já iniciou
 * outra criada depois dela) que foi removida: neste Jira, tickets de backlog (ex. "Extensões") podem
 * ter `createdDate` anos mais velho que qualquer sprint atual, então basta o dev estar trabalhando em
 * QUALQUER coisa mais nova pra regra classificar o ticket antigo como "pulado" — na prática isso
 * invertia a fila pra mais-nova-primeiro quase sempre, o oposto do que faz sentido (validado com
 * Richard em casos reais — ver histórico de commits).
 */
export function resolveQueuedActivities(activities: Activity[]): Activity[] {
  const notStarted = activities.filter((a) => a.notStarted);
  return [...notStarted].sort((a, b) => a.createdDate.localeCompare(b.createdDate));
}

/** True quando o dev não tem mais nada por implementar entre as atividades listadas — Implementação atendida (ou a story inteira concluída) em todas. Não considera o Teste: esperar o teste não ocupa o dev. */
export function isDeveloperAvailable(activities: Activity[]): boolean {
  return activities.length > 0 && activities.every((a) => a.implDone || a.isDone);
}

/**
 * Data em que o dev projeta ficar livre de todo trabalho de Implementação pendente — o próximo dia
 * útil após a ÚLTIMA barra de Implementação em andamento (a caixa tracejada `implWindow.end` já
 * exibida na tela pra cada atividade pendente), nunca antes de amanhã (o dev está em cima de alguma
 * dessas atividades hoje, não importa quantas horas restam nela — ver histórico de commits: um
 * cálculo por soma de horas restantes já errou a data em 4 casos reais diferentes, incl. tarefas
 * atrasadas com `implWindow.end` no passado e tarefas com horas estimadas muito altas que empurravam
 * a data dias além do que fazia sentido). Dev já disponível (nada pendente) não tem previsão (null).
 */
export function projectDeveloperAvailabilityDate(activities: Activity[], today: string, hoursPerDay: number): string | null {
  const pending = activities.filter((a) => !(a.implDone || a.isDone) && !a.notStarted);
  if (pending.length === 0) return null;
  const tomorrow = nextBusinessDay(today);
  const implEnds = pending.map((a) => a.implWindow?.end).filter((end): end is string => end != null);
  if (implEnds.length === 0) return tomorrow;
  const latestImplEnd = implEnds.reduce((latest, end) => (end > latest ? end : latest));
  return latestImplEnd > tomorrow ? latestImplEnd : tomorrow;
}

export interface QueuedProjection {
  activityKey: string;
  window: TimelineWindow;
}

/**
 * Projeta a janela de Implementação de CADA atividade da fila (ver `resolveQueuedActivities`) de um
 * dev, encadeadas em sequência — a 1ª ancorada em `projectDeveloperAvailabilityDate` (quando o dev
 * projeta ficar livre de todo trabalho real pendente: o próximo dia útil após a última barra de
 * Implementação em andamento, real ou já ultrapassada, nunca antes de amanhã), e cada próxima
 * ancorada no fim projetado da anterior (usando a duração real de cada uma via `computeTimeline`).
 * Quando o dev não tem NADA em andamento (já está livre), a âncora cai pra hoje mesmo (ou o próximo
 * dia útil, se hoje for fim de semana/feriado). Array vazio só quando não há fila (nenhuma atividade
 * "Ainda não iniciada"). Uma atividade da fila sem Pontos de Função é pulada (sem entrada no
 * resultado) e não consome tempo da fila — a próxima continua ancorada normalmente a partir da
 * anterior.
 */
export function projectQueuedWindows(
  activities: Activity[],
  today: string,
  hoursPerDay: number,
  hoursPerPfBySprintId: Record<string, number>,
): QueuedProjection[] {
  const queue = resolveQueuedActivities(activities);
  if (queue.length === 0) return [];
  let anchor = projectDeveloperAvailabilityDate(activities, today, hoursPerDay) ?? ceilToBusinessDay(today);
  const results: QueuedProjection[] = [];
  for (const a of queue) {
    if (a.storyPoints === null) continue;
    const hoursPerPf = hoursPerPfBySprintId[a.sprintId];
    const timeline = computeTimeline(a.storyPoints, anchor, hoursPerPf, hoursPerDay);
    results.push({ activityKey: a.key, window: timeline.impl });
    anchor = timeline.impl.end;
  }
  return results;
}

/** "-" é o placeholder de nenhum dev vinculado (ver mapActivity no server) — não faz sentido projetar disponibilidade pra "ninguém". */
export function shouldShowAvailabilityDate(developer: string, available: boolean): boolean {
  return !available && developer !== '-';
}

/** True quando há algum bug ainda aberto (não "Atendida") atribuído a esse dev, em qualquer uma das atividades informadas — não só nas que estão "no nome dele". */
export function isWorkingOnBugs(developerName: string, activities: Activity[]): boolean {
  return activities.some((a) => a.bugs.some((bug) => bug.developer === developerName && !isResolvedBug(bug.status)));
}

/** Filtro de linhas acionado ao clicar nos itens da legenda — combina como E (AND). */
export function matchesLegendFilter(
  activity: Activity,
  filters: {
    bugOnly: boolean;
    atrasoOnly: boolean;
    addedLateOnly?: boolean;
    earlyDeliveryOnly?: boolean;
    myTasksOnly?: boolean;
    currentUserDisplayName?: string | null;
  },
): boolean {
  if (filters.bugOnly && activity.bugs.length === 0) return false;
  if (filters.atrasoOnly && !activity.isOverdue) return false;
  if (filters.addedLateOnly && !activity.addedAfterSprintStart) return false;
  if (filters.earlyDeliveryOnly && !activity.earlyDelivery) return false;
  if (filters.myTasksOnly) {
    const currentUser = filters.currentUserDisplayName?.trim().toLowerCase();
    if (!currentUser || activity.developer.trim().toLowerCase() !== currentUser) return false;
  }
  return true;
}

/**
 * Retângulo tracejado de "Tracejar barra de atraso" (configurável), cobrindo só o trecho que passou
 * do previsto — de `boxRight` (fim da caixa tracejada, previsto) até `fillRight` (fim real do
 * preenchimento). Mesmo limiar de atraso do marcador em `PhaseBar` (`fillRight > boxRight + 1`).
 */
export function computeOverrunDash(boxRight: number, fillRight: number, dashDelayBar: boolean): { left: number; width: number } | null {
  if (!dashDelayBar) return null;
  if (fillRight <= boxRight + 1) return null;
  return { left: boxRight, width: Math.max(fillRight - boxRight, 4) };
}

/**
 * Concluída = Concluída de fato OU Aguardando liberação (Teste já atendido) — mesmo critério
 * "funcionalmente concluída" usado na Assertividade. Bugs nunca entram na conta: o total é sempre
 * o número de atividades (stories), bugs são sub-itens de cada uma, não contam à parte.
 */
export function computeSprintCompletion(activities: Activity[]): { doneCount: number; totalCount: number; percent: number } {
  const totalCount = activities.length;
  const doneCount = activities.filter((a) => a.isDone || a.testDone).length;
  const percent = totalCount === 0 ? 0 : Math.round((doneCount / totalCount) * 100);
  return { doneCount, totalCount, percent };
}

/** Tooltip do botão de sprint: % de cada status entre as atividades, uma linha por status. */
export function formatStatusBreakdownTooltip(activities: Activity[]): string {
  const total = activities.length;
  if (total === 0) return '';
  return computeStatusSummaries(activities)
    .map((s) => `${s.status}: ${Math.round((s.activities / total) * 100)}% (${s.activities})`)
    .join('\n');
}
