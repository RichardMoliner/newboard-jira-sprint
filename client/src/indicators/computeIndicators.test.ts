import { describe, expect, test } from 'vitest';
import {
  computeBugLabelSummaries,
  computeBugRequesterSummaries,
  computeBugResolverSummaries,
  computeBugsByStatusGroup,
  computeBurndown,
  computeFlowMetrics,
  computeHoursPerPfByDeveloper,
  computeHoursSummary,
  computeKpis,
  computePersonSummaries,
  computeSprintSummaries,
  computeStatusCycleTime,
  computeStatusSummaries,
  foldStatusSummariesForChart,
  computeRealizedProductivity,
  topActivitiesByBugCount,
} from './computeIndicators.js';
import type { Activity, SprintInfo } from '../types.js';

/** Atalho pra montar o mapa `hoursPerPfBySprintId` com um único valor pra sprint '7590' — todas as
 * atividades de teste deste arquivo usam esse id de sprint por padrão. */
function hpf(value: number): Record<string, number> {
  return { '7590': value };
}

function sprintInfo(overrides: Partial<SprintInfo> = {}): SprintInfo {
  return {
    id: '7590',
    name: 'ALM S09 2026 Edital',
    startDate: '2026-09-03',
    endDate: '2026-09-08',
    startDateTime: '2026-09-03T00:00:00.000-03:00',
    endDateTime: '2026-09-08T23:59:00.000-03:00',
    ...overrides,
  };
}

function activity(overrides: Partial<Activity>): Activity {
  return {
    key: 'EC-1',
    url: 'https://desenv.betha.com.br/browse/EC-1',
    title: 'Atividade',
    sprintId: '7590',
    sprintName: 'ALM S09 2026 Edital',
    isCarried: false,
    developer: 'Fulano',
    tester: null,
    requester: null,
    storyPoints: 5,
    startDate: '2026-09-03',
    createdDate: '2026-09-03',
    dueDate: '2026-09-10',
    deliveredDate: null,
    deliveredOnTime: null,
    assertividadePercent: null,
    assertividadeComBugsPercent: null,
    status: 'Em andamento',
    isDone: false,
    isOverdue: false,
    notStarted: false,
    implDone: false,
    implDoneDate: null,
    testDone: false,
    implWindow: null,
    testWindow: null,
    statusHistory: [],
    implEstimatedHours: null,
    testEstimatedHours: null,
    implLoggedHours: null,
    testLoggedHours: null,
    bugsLoggedHours: null,
    implBugsLoggedHours: null,
    testBugsLoggedHours: null,
    worklogEntries: [],
    bugs: [],
    addedAfterSprintStart: false,
    sprintEnteredAt: null,
    notImpactsDeploy: false,
    earlyDelivery: false,
    featureFlag: false,
    legalRequirement: null,
    legalDeadline: null,
    ...overrides,
  };
}

describe('computeKpis', () => {
  test('counts totals, done, at-risk and carried activities', () => {
    const activities = [
      activity({ key: 'A', isDone: true, storyPoints: 10 }),
      activity({ key: 'B', isOverdue: true, storyPoints: 5 }),
      activity({ key: 'C', isCarried: true, storyPoints: 3 }),
      activity({ key: 'D', storyPoints: null }),
    ];

    const kpis = computeKpis(activities, '2026-09-08');

    expect(kpis.totalActivities).toBe(4);
    expect(kpis.totalStoryPoints).toBe(18);
    expect(kpis.doneCount).toBe(1);
    expect(kpis.atRiskCount).toBe(1);
    expect(kpis.carriedCount).toBe(1);
  });

  test('counts open bugs and computes the average bugs per activity', () => {
    const activities = [
      activity({ key: 'A', bugs: [{ key: 'B1', title: 'x', developer: null, status: 's', startDate: '2026-09-01', endDate: '2026-09-02', worklogEntries: [], artifact: null, labels: [], url: '' }] }),
      activity({ key: 'B', bugs: [] }),
    ];

    const kpis = computeKpis(activities, '2026-09-08');

    expect(kpis.openBugsCount).toBe(1);
    expect(kpis.bugsPerActivity).toBeCloseTo(0.5);
  });

  test('counts bugs by artifact (requisito vs implementacao)', () => {
    const bug = (artifact: Activity['bugs'][number]['artifact']) => ({
      key: 'B1',
      title: 'x',
      developer: null,
      status: 's',
      startDate: '2026-09-01',
      endDate: '2026-09-02',
      worklogEntries: [],
      artifact,
      labels: [],
      url: '',
      requester: null,
    });
    const activities = [
      activity({ key: 'A', bugs: [bug('requisito'), bug('requisito')] }),
      activity({ key: 'B', bugs: [bug('implementacao')] }),
      activity({ key: 'C', bugs: [bug(null)] }),
    ];

    const kpis = computeKpis(activities, '2026-09-08');

    expect(kpis.bugsRequisitoCount).toBe(2);
    expect(kpis.bugsImplementacaoCount).toBe(1);
  });

  test('counts rejected bugs (Não atendida) by artifact', () => {
    const bug = (artifact: Activity['bugs'][number]['artifact'], status: string) => ({
      key: 'B1',
      title: 'x',
      developer: null,
      status,
      startDate: '2026-09-01',
      endDate: '2026-09-02',
      worklogEntries: [],
      artifact,
      labels: [],
      url: '',
    });
    const activities = [
      activity({ key: 'A', bugs: [bug('requisito', 'Não atendida'), bug('requisito', 'Atendida')] }),
      activity({ key: 'B', bugs: [bug('implementacao', 'Não atendida')] }),
      activity({ key: 'C', bugs: [bug('implementacao', 'Em correção')] }),
    ];

    const kpis = computeKpis(activities, '2026-09-08');

    expect(kpis.bugsRequisitoRejeitadosCount).toBe(1);
    expect(kpis.bugsImplementacaoRejeitadosCount).toBe(1);
    expect(kpis.bugsRejeitadosCount).toBe(2);
  });

  test('counts bugs em análise (Disponível para correção) and em correção (Em correção onward), excluding closed bugs', () => {
    const bug = (status: string) => ({
      key: 'B1',
      title: 'x',
      developer: null,
      status,
      startDate: '2026-09-01',
      endDate: '2026-09-02',
      worklogEntries: [],
      artifact: null,
      labels: [],
      url: '',
    });
    const activities = [
      activity({ key: 'A', bugs: [bug('Disponível para correção')] }),
      activity({ key: 'B', bugs: [bug('Em correção')] }),
      activity({ key: 'C', bugs: [bug('Disponível para testes')] }),
      activity({ key: 'D', bugs: [bug('Em testes')] }),
      activity({ key: 'E', bugs: [bug('Atendida')] }),
      activity({ key: 'F', bugs: [bug('Não atendida')] }),
    ];

    const kpis = computeKpis(activities, '2026-09-08');

    expect(kpis.bugsEmAnaliseCount).toBe(1);
    expect(kpis.bugsEmCorrecaoCount).toBe(3);
    expect(kpis.bugsCorrigidosCount).toBe(2);
    expect(kpis.bugsEmAnaliseCount + kpis.bugsEmCorrecaoCount + kpis.bugsCorrigidosCount).toBe(kpis.openBugsCount);
  });

  test('returns zeroed KPIs for an empty activity list', () => {
    const kpis = computeKpis([], '2026-09-08');
    expect(kpis.totalActivities).toBe(0);
    expect(kpis.bugsPerActivity).toBe(0);
    expect(kpis.bugsEmAnaliseCount).toBe(0);
    expect(kpis.bugsEmCorrecaoCount).toBe(0);
    expect(kpis.bugsCorrigidosCount).toBe(0);
  });

  test('counts activities added after sprint start and sums their story points', () => {
    const activities = [
      activity({ key: 'A', addedAfterSprintStart: true, storyPoints: 4 }),
      activity({ key: 'B', addedAfterSprintStart: true, storyPoints: 2 }),
      activity({ key: 'C', addedAfterSprintStart: false, storyPoints: 10 }),
    ];

    const kpis = computeKpis(activities, '2026-09-08');

    expect(kpis.addedLateCount).toBe(2);
    expect(kpis.addedLateStoryPoints).toBe(6);
  });

  test('treats a null storyPoints on an added-late activity as 0 towards the sum', () => {
    const activities = [activity({ key: 'A', addedAfterSprintStart: true, storyPoints: null })];

    const kpis = computeKpis(activities, '2026-09-08');

    expect(kpis.addedLateCount).toBe(1);
    expect(kpis.addedLateStoryPoints).toBe(0);
  });

  test('zeroes added-late KPIs when nothing was added after sprint start', () => {
    const kpis = computeKpis([activity({ addedAfterSprintStart: false })], '2026-09-08');
    expect(kpis.addedLateCount).toBe(0);
    expect(kpis.addedLateStoryPoints).toBe(0);
  });

  test('counts testDone (Aguardando liberação) activities as done, same as isDone', () => {
    const activities = [
      activity({ key: 'A', isDone: false, testDone: true }),
      activity({ key: 'B', isDone: false, testDone: false }),
    ];
    const kpis = computeKpis(activities, '2026-09-08');
    expect(kpis.doneCount).toBe(1);
  });

  test('does not count a testDone activity towards inProgressOnTimeCount', () => {
    const activities = [activity({ key: 'A', isDone: false, testDone: true, isOverdue: false })];
    const kpis = computeKpis(activities, '2026-09-08');
    expect(kpis.inProgressOnTimeCount).toBe(0);
  });
});

describe('computeBugsByStatusGroup', () => {
  function bug(overrides: Partial<Activity['bugs'][number]> = {}) {
    return {
      key: 'B-1',
      title: 'x',
      developer: 'Fulano',
      status: 'Disponível para correção',
      startDate: '2026-09-01',
      endDate: '2026-09-02',
      worklogEntries: [],
      artifact: 'implementacao' as const,
      labels: [],
      url: '',
      ...overrides,
    };
  }

  test('groups bugs into análise, correção and corrigido, keeping title, developer and artifact', () => {
    const activities = [
      activity({
        key: 'A',
        bugs: [bug({ key: 'B1', title: 'Erro no cálculo', status: 'Disponível para correção', developer: 'Ana', artifact: 'requisito' })],
      }),
      activity({ key: 'B', bugs: [bug({ key: 'B2', title: 'Tela não carrega', status: 'Em correção', developer: 'Bruno' })] }),
      activity({ key: 'C', bugs: [bug({ key: 'B3', title: 'Filtro quebrado', status: 'Em testes', developer: 'Carla' })] }),
      activity({ key: 'D', bugs: [bug({ key: 'B4', title: 'Exportação falha', status: 'Atendida', developer: 'Duda' })] }),
      activity({ key: 'E', bugs: [bug({ key: 'B5', title: 'Layout quebrado', status: 'Não atendida', developer: null, artifact: null })] }),
    ];

    const groups = computeBugsByStatusGroup(activities);

    expect(groups.analise).toEqual([
      { key: 'B1', status: 'Disponível para correção', title: 'Erro no cálculo', developer: 'Ana', artifact: 'requisito' },
    ]);
    expect(groups.correcao).toEqual([
      { key: 'B2', status: 'Em correção', title: 'Tela não carrega', developer: 'Bruno', artifact: 'implementacao' },
      { key: 'B3', status: 'Em testes', title: 'Filtro quebrado', developer: 'Carla', artifact: 'implementacao' },
    ]);
    expect(groups.corrigido).toEqual([
      { key: 'B4', status: 'Atendida', title: 'Exportação falha', developer: 'Duda', artifact: 'implementacao' },
      { key: 'B5', status: 'Não atendida', title: 'Layout quebrado', developer: null, artifact: null },
    ]);
  });

  test('sorts each group by status, ascending', () => {
    const activities = [
      activity({ key: 'A', bugs: [bug({ key: 'B1', status: 'Em testes', developer: 'Ana' })] }),
      activity({ key: 'B', bugs: [bug({ key: 'B2', status: 'Em correção', developer: 'Bruno' })] }),
      activity({ key: 'C', bugs: [bug({ key: 'B3', status: 'Disponível para testes', developer: 'Carla' })] }),
      activity({ key: 'D', bugs: [bug({ key: 'B4', status: 'Não atendida', developer: 'Duda' })] }),
      activity({ key: 'E', bugs: [bug({ key: 'B5', status: 'Atendida', developer: 'Elisa' })] }),
    ];

    const groups = computeBugsByStatusGroup(activities);

    expect(groups.correcao.map((b) => b.key)).toEqual(['B3', 'B2', 'B1']);
    expect(groups.corrigido.map((b) => b.key)).toEqual(['B5', 'B4']);
  });

  test('returns empty groups for no bugs', () => {
    const groups = computeBugsByStatusGroup([activity({ key: 'A', bugs: [] })]);
    expect(groups).toEqual({ analise: [], correcao: [], corrigido: [] });
  });
});

describe('computeRealizedProductivity', () => {
  test('returns null with zero sample size when there are no completed activities', () => {
    const activities = [activity({ key: 'A', isDone: false })];
    const result = computeRealizedProductivity(activities, hpf(5), 30);
    expect(result.hoursPerPf).toBeNull();
    expect(result.accuracyPercent).toBeNull();
    expect(result.sampleSize).toBe(0);
  });

  test('computes hours per PF for a single completed activity from logged hours', () => {
    const activities = [activity({ key: 'A', isDone: true, storyPoints: 5, implLoggedHours: 24, testLoggedHours: 8 })];
    // 24h + 8h = 32h apontadas para 5 PF -> 6.4h/PF
    const result = computeRealizedProductivity(activities, hpf(5), 30);
    expect(result.hoursPerPf).toBeCloseTo(6.4);
    expect(result.sampleSize).toBe(1);
  });

  test('weights the average by story points across completed activities', () => {
    const activities = [
      activity({ key: 'A', isDone: true, storyPoints: 10, implLoggedHours: 64, testLoggedHours: 0 }), // 64h / 10 PF
      activity({ key: 'B', isDone: true, storyPoints: 2, implLoggedHours: 8, testLoggedHours: 0 }), // 8h / 2 PF
    ];
    // (64h + 8h) / (10 PF + 2 PF) = 72 / 12 = 6
    const result = computeRealizedProductivity(activities, hpf(5), 30);
    expect(result.hoursPerPf).toBeCloseTo(72 / 12);
    expect(result.sampleSize).toBe(2);
  });

  test('ignores activities not done, without an estimate, or without any logged hours', () => {
    const activities = [
      activity({ key: 'A', isDone: true, storyPoints: 5, implLoggedHours: 32, testLoggedHours: 0 }),
      activity({ key: 'B', isDone: false, storyPoints: 5, implLoggedHours: 32 }),
      activity({ key: 'C', isDone: true, storyPoints: null, implLoggedHours: 32 }),
      activity({ key: 'D', isDone: true, storyPoints: 5, implLoggedHours: null, testLoggedHours: null }),
    ];
    const result = computeRealizedProductivity(activities, hpf(5), 30);
    expect(result.sampleSize).toBe(1);
    expect(result.hoursPerPf).toBeCloseTo(6.4);
  });

  test('treats a null implLoggedHours or testLoggedHours as 0 when summing, as long as one of them has data', () => {
    const activities = [activity({ key: 'A', isDone: true, storyPoints: 10, implLoggedHours: 40, testLoggedHours: null })];
    // apontado: 40h + 0h = 40h / 10 PF = 4h/PF
    const result = computeRealizedProductivity(activities, hpf(5), 30);
    expect(result.hoursPerPf).toBeCloseTo(4);
  });

  test('computes 100% accuracy when total estimated hours match total logged hours', () => {
    const activities = [activity({ key: 'A', isDone: true, storyPoints: 10, implLoggedHours: 60, testLoggedHours: 20 })];
    // estimado: 10 PF x 8h/PF = 80h; apontado: 60h + 20h = 80h
    const result = computeRealizedProductivity(activities, hpf(8), 30);
    expect(result.accuracyPercent).toBeCloseTo(100);
  });

  test('effectiveHoursPerPf echoes the single configured hoursPerPf when all activities share one sprint', () => {
    const activities = [activity({ key: 'A', isDone: true, storyPoints: 10, implLoggedHours: 50, testLoggedHours: 14 })];
    const result = computeRealizedProductivity(activities, hpf(5), 30);
    expect(result.effectiveHoursPerPf).toBeCloseTo(5);
  });

  test('effectiveHoursPerPf becomes a PF-weighted average across sprints with different hours/PF', () => {
    const activities = [
      activity({ key: 'A', sprintId: 'S1', isDone: true, storyPoints: 10, implLoggedHours: 1, testLoggedHours: 0 }),
      activity({ key: 'B', sprintId: 'S2', isDone: true, storyPoints: 30, implLoggedHours: 1, testLoggedHours: 0 }),
    ];
    // (10*8 + 30*4) / (10+30) = (80+120)/40 = 5
    const result = computeRealizedProductivity(activities, { S1: 8, S2: 4 }, 30);
    expect(result.effectiveHoursPerPf).toBeCloseTo(5);
  });

  test('weights the estimated hours by each activity\'s own sprint when sprints have different hours/PF', () => {
    const activities = [
      activity({ key: 'A', sprintId: 'S1', isDone: true, storyPoints: 10, implLoggedHours: 60, testLoggedHours: 20 }),
      activity({ key: 'B', sprintId: 'S2', isDone: true, storyPoints: 10, implLoggedHours: 30, testLoggedHours: 10 }),
    ];
    // S1: 10 PF x 8h/PF = 80h estimado; S2: 10 PF x 4h/PF = 40h estimado; total estimado = 120h
    // apontado: (60+20) + (30+10) = 120h -> 120/120 = 100%
    const result = computeRealizedProductivity(activities, { S1: 8, S2: 4 }, 30);
    expect(result.accuracyPercent).toBeCloseTo(100);
  });

  test('computes accuracy above 100% when more hours were logged than estimated (subestimamos)', () => {
    const activities = [activity({ key: 'A', isDone: true, storyPoints: 10, implLoggedHours: 50, testLoggedHours: 14 })];
    // estimado: 10 PF x 5h/PF = 50h; apontado: 50h + 14h = 64h -> 64/50 = 128%
    const result = computeRealizedProductivity(activities, hpf(5), 30);
    expect(result.accuracyPercent).toBeCloseTo(128);
  });

  test('computes accuracy below 100% when fewer hours were logged than estimated (superestimamos)', () => {
    const activities = [activity({ key: 'A', isDone: true, storyPoints: 10, implLoggedHours: 30, testLoggedHours: 18 })];
    // estimado: 10 PF x 8h/PF = 80h; apontado: 30h + 18h = 48h -> 48/80 = 60%
    const result = computeRealizedProductivity(activities, hpf(8), 30);
    expect(result.accuracyPercent).toBeCloseTo(60);
  });

  test('returns null for both metrics when there are no eligible activities', () => {
    const activities = [activity({ key: 'A', isDone: false, storyPoints: 5, implLoggedHours: 10 })];
    const result = computeRealizedProductivity(activities, hpf(5), 30);
    expect(result.hoursPerPf).toBeNull();
    expect(result.accuracyPercent).toBeNull();
    expect(result.sampleSize).toBe(0);
  });

  test('excludes a done activity with no logged hours at all', () => {
    const activities = [activity({ key: 'A', isDone: true, storyPoints: 5, implLoggedHours: null, testLoggedHours: null })];
    const result = computeRealizedProductivity(activities, hpf(5), 30);
    expect(result.hoursPerPf).toBeNull();
    expect(result.accuracyPercent).toBeNull();
    expect(result.sampleSize).toBe(0);
  });

  test('accuracyWithBugsPercent equals accuracyPercent when there are no bug hours', () => {
    const activities = [activity({ key: 'A', isDone: true, storyPoints: 10, implLoggedHours: 50, testLoggedHours: 14 })];
    const result = computeRealizedProductivity(activities, hpf(5), 30);
    expect(result.accuracyWithBugsPercent).toBeCloseTo(result.accuracyPercent!);
  });

  test('accuracyWithBugsPercent adds bug hours on top of Implementação + Teste', () => {
    const activities = [activity({ key: 'A', isDone: true, storyPoints: 10, implLoggedHours: 50, testLoggedHours: 14, bugsLoggedHours: 16 })];
    // estimado: 10 PF x 5h/PF = 50h; apontado com bugs: 50h + 14h + 16h = 80h -> 80/50 = 160%
    const result = computeRealizedProductivity(activities, hpf(5), 30);
    expect(result.accuracyPercent).toBeCloseTo(128); // sem bugs, igual ao teste acima
    expect(result.accuracyWithBugsPercent).toBeCloseTo(160);
  });

  test('testSharePercent computes the share of Teste hours out of Implementação + Teste, ignoring bugs', () => {
    const activities = [activity({ key: 'A', isDone: true, storyPoints: 10, implLoggedHours: 70, testLoggedHours: 30, bugsLoggedHours: 100 })];
    // 30h de Teste em 100h de Impl+Teste (bugs de fora) -> 30%
    const result = computeRealizedProductivity(activities, hpf(5), 30);
    expect(result.testSharePercent).toBeCloseTo(30);
  });

  test('leaves testSharePercent null when there are no eligible activities', () => {
    const activities = [activity({ key: 'A', isDone: false, storyPoints: 5, implLoggedHours: 10 })];
    const result = computeRealizedProductivity(activities, hpf(5), 30);
    expect(result.testSharePercent).toBeNull();
  });

  // Implementação + Teste "Atendida" (status "Aguardando liberação") já é trabalho funcionalmente
  // concluído — não devia esperar o fechamento formal da story (isDone) pra entrar nos indicadores.
  test('includes an activity awaiting release (testDone) even though the story itself is not formally closed', () => {
    const activities = [
      activity({ key: 'A', isDone: false, testDone: true, storyPoints: 10, implLoggedHours: 40, testLoggedHours: 10 }),
    ];
    const result = computeRealizedProductivity(activities, hpf(5), 30);
    expect(result.sampleSize).toBe(1);
    expect(result.hoursPerPf).toBeCloseTo(5);
  });
});

describe('computeRealizedProductivity — hoursPerPfImpl / hoursPerPfTest', () => {
  test('splits the realized hours/PF into Implementação-only and Teste-only, using the assumed 70/30 split', () => {
    const activities = [activity({ key: 'A', isDone: true, storyPoints: 10, implLoggedHours: 21, testLoggedHours: 9 })];
    // PF Impl = 10*0.7=7 -> 21h/7PF=3h/PF; PF Teste = 10*0.3=3 -> 9h/3PF=3h/PF
    const result = computeRealizedProductivity(activities, hpf(5), 30);
    expect(result.hoursPerPfImpl).toBeCloseTo(3);
    expect(result.hoursPerPfTest).toBeCloseTo(3);
  });

  test('sums PF and hours across multiple eligible activities before dividing', () => {
    const activities = [
      activity({ key: 'A', isDone: true, storyPoints: 10, implLoggedHours: 21, testLoggedHours: 9 }),
      activity({ key: 'B', isDone: true, storyPoints: 5, implLoggedHours: 3.5, testLoggedHours: 1.5 }),
    ];
    // PF Impl total = 15*0.7=10.5 -> (21+3.5)/10.5; PF Teste total = 15*0.3=4.5 -> (9+1.5)/4.5
    const result = computeRealizedProductivity(activities, hpf(5), 30);
    expect(result.hoursPerPfImpl).toBeCloseTo(24.5 / 10.5);
    expect(result.hoursPerPfTest).toBeCloseTo(10.5 / 4.5);
  });

  test('treats a null implLoggedHours as 0 towards hoursPerPfImpl, independent of hoursPerPfTest', () => {
    const activities = [activity({ key: 'A', isDone: true, storyPoints: 10, implLoggedHours: null, testLoggedHours: 9 })];
    const result = computeRealizedProductivity(activities, hpf(5), 30);
    expect(result.hoursPerPfImpl).toBeCloseTo(0);
    expect(result.hoursPerPfTest).toBeCloseTo(3);
  });

  test('is null for both when there are no eligible activities', () => {
    const activities = [activity({ key: 'A', isDone: false, storyPoints: 5, implLoggedHours: 10 })];
    const result = computeRealizedProductivity(activities, hpf(5), 30);
    expect(result.hoursPerPfImpl).toBeNull();
    expect(result.hoursPerPfTest).toBeNull();
  });
});

describe('computePersonSummaries', () => {
  function bug(artifact: 'requisito' | 'implementacao' | null, overrides: Partial<Activity['bugs'][number]> = {}) {
    return {
      key: 'B1',
      title: 'x',
      developer: null,
      status: 's',
      startDate: '2026-09-01',
      endDate: '2026-09-02',
      worklogEntries: [],
      artifact,
      labels: [],
      url: '',
      requester: null,
      ...overrides,
    };
  }

  test('aggregates activities, story points and bugs per developer', () => {
    const activities = [
      activity({ key: 'A', developer: 'Alicio', storyPoints: 10, isDone: true }),
      activity({
        key: 'B',
        developer: 'Alicio',
        storyPoints: 5,
        isOverdue: true,
        bugs: [bug(null)],
      }),
      activity({ key: 'C', developer: 'Bia', storyPoints: null }),
    ];

    const summaries = computePersonSummaries(activities);
    const alicio = summaries.find((s) => s.person === 'Alicio');
    const bia = summaries.find((s) => s.person === 'Bia');

    expect(alicio).toEqual({
      person: 'Alicio',
      activities: 2,
      storyPoints: 15,
      bugsImplementacaoCount: 0,
      bugsImplementacaoAtendidosCount: 0,
      bugsImplementacaoRejeitadosCount: 0,
      done: 1,
      atRisk: 1,
      inProgress: 0,
      noEstimate: 0,
    });
    expect(bia).toEqual({
      person: 'Bia',
      activities: 1,
      storyPoints: 0,
      bugsImplementacaoCount: 0,
      bugsImplementacaoAtendidosCount: 0,
      bugsImplementacaoRejeitadosCount: 0,
      done: 0,
      atRisk: 0,
      inProgress: 1,
      noEstimate: 1,
    });
  });

  test('breaks down implementation bugs per developer by status (atendida/não atendida) — requisito and sem-artefato bugs do not count here', () => {
    const activities = [
      activity({
        key: 'A',
        developer: 'Dani',
        bugs: [
          bug('implementacao', { status: 'Atendida' }),
          bug('implementacao', { status: 'Não atendida' }),
          bug('implementacao', { status: 'Em correção' }),
          bug('requisito', { status: 'Atendida' }),
          bug(null, { status: 'Atendida' }),
        ],
      }),
    ];
    const dani = computePersonSummaries(activities).find((s) => s.person === 'Dani');
    expect(dani).toMatchObject({
      bugsImplementacaoCount: 3,
      bugsImplementacaoAtendidosCount: 1,
      bugsImplementacaoRejeitadosCount: 1,
    });
  });

  test('sorts summaries by story points descending', () => {
    const activities = [
      activity({ key: 'A', developer: 'Baixo', storyPoints: 2 }),
      activity({ key: 'B', developer: 'Alto', storyPoints: 20 }),
    ];
    const summaries = computePersonSummaries(activities);
    expect(summaries.map((s) => s.person)).toEqual(['Alto', 'Baixo']);
  });

  test('counts a testDone (Aguardando liberação) activity as done, not in progress', () => {
    const activities = [activity({ key: 'A', developer: 'Fulano', isDone: false, testDone: true })];
    const summaries = computePersonSummaries(activities);
    const fulano = summaries.find((s) => s.person === 'Fulano');
    expect(fulano?.done).toBe(1);
    expect(fulano?.inProgress).toBe(0);
  });
});

describe('computeBugRequesterSummaries', () => {
  function reqBug(overrides: Partial<Activity['bugs'][number]> = {}) {
    return {
      key: 'B1',
      title: 'x',
      developer: null,
      status: 'Atendida',
      startDate: '2026-09-01',
      endDate: '2026-09-02',
      worklogEntries: [],
      artifact: 'requisito' as const,
      labels: [],
      url: '',
      ...overrides,
    };
  }

  test('groups requisito bugs by the PO (requester) of the main story, not the activity developer', () => {
    const activities = [
      activity({
        key: 'A',
        developer: 'Dev Qualquer',
        requester: 'Talissa',
        bugs: [reqBug({ status: 'Atendida' }), reqBug({ status: 'Não atendida' })],
      }),
      activity({
        key: 'B',
        developer: 'Dev Qualquer',
        requester: 'Patrick',
        bugs: [reqBug({ status: 'Atendida' })],
      }),
    ];

    const summaries = computeBugRequesterSummaries(activities);

    expect(summaries).toEqual([
      { person: 'Talissa', atendidos: 1, rejeitados: 1 },
      { person: 'Patrick', atendidos: 1, rejeitados: 0 },
    ]);
  });

  test('ignores bugs that are not of artifact "requisito"', () => {
    const activities = [
      activity({
        requester: 'Talissa',
        bugs: [reqBug({ artifact: 'implementacao', status: 'Atendida' })],
      }),
    ];
    expect(computeBugRequesterSummaries(activities)).toEqual([]);
  });

  test('ignores requisito bugs whose story has no PO (requester not set)', () => {
    const activities = [activity({ requester: null, bugs: [reqBug({ status: 'Atendida' })] })];
    expect(computeBugRequesterSummaries(activities)).toEqual([]);
  });

  test('ignores requisito bugs still open (neither Atendida nor Não atendida)', () => {
    const activities = [activity({ requester: 'Talissa', bugs: [reqBug({ status: 'Em correção' })] })];
    expect(computeBugRequesterSummaries(activities)).toEqual([]);
  });

  test('sorts by total (atendidos + rejeitados) descending', () => {
    const activities = [
      activity({ requester: 'Menos', bugs: [reqBug({ status: 'Atendida' })] }),
      activity({ key: 'EC-2', requester: 'Mais', bugs: [reqBug({ status: 'Atendida' }), reqBug({ status: 'Não atendida' })] }),
    ];
    expect(computeBugRequesterSummaries(activities).map((s) => s.person)).toEqual(['Mais', 'Menos']);
  });
});

describe('computeBugResolverSummaries', () => {
  function worklog(author: string, hours = 1): Activity['bugs'][number]['worklogEntries'][number] {
    return { subtaskType: 'Bug', author, date: '2026-09-01', hours, comment: null };
  }

  function bug(overrides: Partial<Activity['bugs'][number]> = {}) {
    return {
      key: 'B-1',
      title: 'Bug',
      developer: null,
      status: 'Atendida',
      startDate: '2026-09-01',
      endDate: '2026-09-02',
      worklogEntries: [],
      artifact: null,
      labels: [],
      url: '',
      requester: null,
      ...overrides,
    };
  }

  const ROLES = { Fulano: 'dev', Sicrano: 'dev', Fernanda: 'tester' } as const;

  test('conta bugs "Atendida" por quem logou apontamento nele com papel dev — não pelo assignee ("developer") do bug', () => {
    const activities = [
      activity({
        key: 'A',
        developer: 'Dono da story',
        bugs: [
          bug({ developer: 'Fernanda', worklogEntries: [worklog('Fulano')] }),
          bug({ developer: 'Fernanda', worklogEntries: [worklog('Fulano')] }),
        ],
      }),
      activity({ key: 'B', developer: 'Dono da story', bugs: [bug({ developer: 'Fernanda', worklogEntries: [worklog('Sicrano')] })] }),
    ];

    expect(computeBugResolverSummaries(activities, ROLES)).toEqual([
      { person: 'Fulano', resolvedBugs: 2 },
      { person: 'Sicrano', resolvedBugs: 1 },
    ]);
  });

  test('ignores bugs that are not "Atendida" (ainda não resolvidos)', () => {
    const activities = [activity({ key: 'A', bugs: [bug({ status: 'Em correção', worklogEntries: [worklog('Fulano')] })] })];
    expect(computeBugResolverSummaries(activities, ROLES)).toEqual([]);
  });

  test('ignores bugs sem nenhum apontamento lançado', () => {
    const activities = [activity({ key: 'A', bugs: [bug({ worklogEntries: [] })] })];
    expect(computeBugResolverSummaries(activities, ROLES)).toEqual([]);
  });

  test('ignora apontamentos de quem tem papel "tester" — caso real: tester fecha o bug com uma nota de validação depois do dev já ter corrigido', () => {
    const activities = [
      activity({
        key: 'A',
        bugs: [bug({ worklogEntries: [worklog('Fulano', 1), worklog('Fernanda', 0.25)] })],
      }),
    ];
    expect(computeBugResolverSummaries(activities, ROLES)).toEqual([{ person: 'Fulano', resolvedBugs: 1 }]);
  });

  test('ignora apontamentos de quem não tem papel conhecido (nunca foi assignee de Implementação/Teste na sprint)', () => {
    const activities = [activity({ key: 'A', bugs: [bug({ worklogEntries: [worklog('Desconhecido')] })] })];
    expect(computeBugResolverSummaries(activities, ROLES)).toEqual([]);
  });

  test('não conta o mesmo bug duas vezes pro mesmo dev quando ele lança mais de um apontamento nele', () => {
    const activities = [
      activity({ key: 'A', bugs: [bug({ worklogEntries: [worklog('Fulano', 1), worklog('Fulano', 0.5)] })] }),
    ];
    expect(computeBugResolverSummaries(activities, ROLES)).toEqual([{ person: 'Fulano', resolvedBugs: 1 }]);
  });

  test('bug corrigido por mais de um dev conta pros dois (caso real: pareamento)', () => {
    const activities = [
      activity({ key: 'A', bugs: [bug({ worklogEntries: [worklog('Fulano'), worklog('Sicrano')] })] }),
    ];
    expect(computeBugResolverSummaries(activities, ROLES)).toEqual([
      { person: 'Fulano', resolvedBugs: 1 },
      { person: 'Sicrano', resolvedBugs: 1 },
    ]);
  });
});

describe('computeHoursPerPfByDeveloper', () => {
  test('computes PF dedicated to implementation (storyPoints * implSharePercent/100) and hours de Impl. dividido pelo PF', () => {
    const activities = [activity({ developer: 'Fulano', storyPoints: 10, implLoggedHours: 14 })];
    expect(computeHoursPerPfByDeveloper(activities, 70)).toEqual([{ developer: 'Fulano', pfImpl: 7, implHours: 14, hoursPerPf: 2 }]);
  });

  test('sums PF and hours across multiple activities of the same developer', () => {
    const activities = [
      activity({ key: 'A', developer: 'Fulano', storyPoints: 10, implLoggedHours: 14 }),
      activity({ key: 'B', developer: 'Fulano', storyPoints: 5, implLoggedHours: 6 }),
    ];
    const [result] = computeHoursPerPfByDeveloper(activities, 70);
    expect(result.pfImpl).toBe(10.5);
    expect(result.implHours).toBe(20);
    expect(result.hoursPerPf).toBeCloseTo(20 / 10.5);
  });

  test('has no PF basis to divide by when storyPoints is null — hoursPerPf is null, not Infinity', () => {
    const activities = [activity({ developer: 'Fulano', storyPoints: null, implLoggedHours: 5 })];
    expect(computeHoursPerPfByDeveloper(activities, 70)).toEqual([{ developer: 'Fulano', pfImpl: 0, implHours: 5, hoursPerPf: null }]);
  });

  test('is 0 hours per PF when there is a PF basis but no hours logged yet — not a divide-by-zero case', () => {
    const activities = [activity({ developer: 'Fulano', storyPoints: 10, implLoggedHours: null })];
    expect(computeHoursPerPfByDeveloper(activities, 70)).toEqual([{ developer: 'Fulano', pfImpl: 7, implHours: 0, hoursPerPf: 0 }]);
  });

  test('groups independently by developer', () => {
    const activities = [
      activity({ key: 'A', developer: 'Alicio', storyPoints: 10, implLoggedHours: 7 }),
      activity({ key: 'B', developer: 'Bia', storyPoints: 20, implLoggedHours: 28 }),
    ];
    const result = computeHoursPerPfByDeveloper(activities, 70);
    expect(result.map((r) => r.developer).sort()).toEqual(['Alicio', 'Bia']);
  });

  test('sorts ascending by hoursPerPf (fewer hours per PF = more efficient, shown first), no-PF-basis developers last', () => {
    const activities = [
      activity({ key: 'A', developer: 'Lento', storyPoints: 5, implLoggedHours: 20 }),
      activity({ key: 'B', developer: 'Rapido', storyPoints: 5, implLoggedHours: 5 }),
      activity({ key: 'C', developer: 'SemPF', storyPoints: null, implLoggedHours: 10 }),
    ];
    const result = computeHoursPerPfByDeveloper(activities, 70);
    expect(result.map((r) => r.developer)).toEqual(['Rapido', 'Lento', 'SemPF']);
  });
});

describe('computeSprintSummaries', () => {
  test('aggregates activities per sprint', () => {
    const activities = [
      activity({ key: 'A', sprintName: 'Sprint 1', storyPoints: 10, isDone: true }),
      activity({ key: 'B', sprintName: 'Sprint 1', storyPoints: 5, isOverdue: true }),
      activity({ key: 'C', sprintName: 'Sprint 2', storyPoints: 3 }),
    ];

    const summaries = computeSprintSummaries(activities, hpf(4), 30);
    const sprint1 = summaries.find((s) => s.sprintName === 'Sprint 1');

    expect(sprint1).toEqual({
      sprintName: 'Sprint 1',
      activities: 2,
      totalStoryPoints: 15,
      bugsImplementacaoCount: 0,
      bugsImplementacaoRejeitadosCount: 0,
      bugsRequisitoCount: 0,
      bugsRequisitoRejeitadosCount: 0,
      done: 1,
      atRisk: 1,
      hoursPerPf: null,
      hoursPerPfImpl: null,
      hoursPerPfTest: null,
      bugFixHours: 0,
      bugTestHours: 0,
      accuracyPercent: null,
    });
  });

  test('separates bugs by artifact (implementação/requisito) and highlights rejected ones within each', () => {
    const bug = (overrides: Partial<Activity['bugs'][number]> = {}) => ({
      key: 'B',
      title: 'x',
      developer: null,
      status: 'Atendida',
      startDate: '2026-09-01',
      endDate: '2026-09-02',
      worklogEntries: [],
      artifact: null as Activity['bugs'][number]['artifact'],
      labels: [],
      url: '',
      ...overrides,
    });
    const activities = [
      activity({
        key: 'A',
        sprintName: 'Sprint 1',
        bugs: [
          bug({ artifact: 'implementacao', status: 'Atendida' }),
          bug({ artifact: 'implementacao', status: 'Não atendida' }),
          bug({ artifact: 'implementacao', status: 'Não atendida' }),
          bug({ artifact: 'requisito', status: 'Atendida' }),
          bug({ artifact: 'requisito', status: 'Não atendida' }),
        ],
      }),
    ];

    const sprint1 = computeSprintSummaries(activities, hpf(4), 30).find((s) => s.sprintName === 'Sprint 1');

    expect(sprint1?.bugsImplementacaoCount).toBe(3);
    expect(sprint1?.bugsImplementacaoRejeitadosCount).toBe(2);
    expect(sprint1?.bugsRequisitoCount).toBe(2);
    expect(sprint1?.bugsRequisitoRejeitadosCount).toBe(1);
  });

  test('counts a testDone (Aguardando liberação) activity as done', () => {
    const activities = [activity({ key: 'A', sprintName: 'Sprint 1', isDone: false, testDone: true })];
    const summaries = computeSprintSummaries(activities, hpf(4), 30);
    expect(summaries.find((s) => s.sprintName === 'Sprint 1')?.done).toBe(1);
  });

  test('computes horas/PF, horas/PF impl/teste, horas de bug e assertividade por sprint', () => {
    const activities = [
      activity({
        key: 'A',
        sprintName: 'Sprint 1',
        storyPoints: 10,
        isDone: true,
        implLoggedHours: 21,
        testLoggedHours: 9,
        implBugsLoggedHours: 2,
        testBugsLoggedHours: 1,
      }),
    ];

    const summaries = computeSprintSummaries(activities, hpf(4), 30);
    const sprint1 = summaries.find((s) => s.sprintName === 'Sprint 1');

    expect(sprint1?.hoursPerPf).toBeCloseTo(3); // (21+9) / 10
    expect(sprint1?.hoursPerPfImpl).toBeCloseTo(3); // 21 / (10 * 0.7)
    expect(sprint1?.hoursPerPfTest).toBeCloseTo(3); // 9 / (10 * 0.3)
    expect(sprint1?.bugFixHours).toBe(2);
    expect(sprint1?.bugTestHours).toBe(1);
    expect(sprint1?.accuracyPercent).toBeCloseTo(75); // 30 apontadas / (10 * 4 estimado) * 100
  });
});

describe('computeStatusSummaries', () => {
  test('aggregates activities per status, counting story points and at-risk activities', () => {
    const activities = [
      activity({ key: 'A', status: 'Em andamento', storyPoints: 10 }),
      activity({ key: 'B', status: 'Em andamento', storyPoints: 5, isOverdue: true }),
      activity({ key: 'C', status: 'Em testes', storyPoints: 3 }),
    ];

    const summaries = computeStatusSummaries(activities);
    const emAndamento = summaries.find((s) => s.status === 'Em andamento');

    expect(emAndamento).toEqual({ status: 'Em andamento', activities: 2, storyPoints: 15, atRisk: 1 });
  });

  test('groups a not-started activity under "Ainda não iniciada", regardless of its raw Jira status', () => {
    const activities = [activity({ key: 'A', notStarted: true, status: 'Novo', storyPoints: 5 })];

    const summaries = computeStatusSummaries(activities);

    expect(summaries).toEqual([{ status: 'Ainda não iniciada', activities: 1, storyPoints: 5, atRisk: 0 }]);
  });

  test('groups a done activity under its real Jira status (e.g. "Atendida"), not a generic label', () => {
    const activities = [activity({ key: 'A', isDone: true, status: 'Atendida', storyPoints: 5 })];

    const summaries = computeStatusSummaries(activities);

    expect(summaries).toEqual([{ status: 'Atendida', activities: 1, storyPoints: 5, atRisk: 0 }]);
  });

  test('treats storyPoints null as 0 when summing', () => {
    const activities = [activity({ key: 'A', status: 'Em andamento', storyPoints: null })];

    const summaries = computeStatusSummaries(activities);

    expect(summaries[0].storyPoints).toBe(0);
  });

  test('orders known statuses by workflow order, regardless of activity count', () => {
    const activities = [
      activity({ key: 'A', isDone: true, status: 'Atendida' }),
      activity({ key: 'B', status: 'Aguardando liberação' }),
      activity({ key: 'C', status: 'Em testes' }),
      activity({ key: 'D', status: 'Ag. início dos testes' }),
      activity({ key: 'E', status: 'Em andamento' }),
      activity({ key: 'F', notStarted: true, status: 'Novo' }),
    ];

    const summaries = computeStatusSummaries(activities);

    expect(summaries.map((s) => s.status)).toEqual([
      'Ainda não iniciada',
      'Em andamento',
      'Ag. início dos testes',
      'Em testes',
      'Aguardando liberação',
      'Atendida',
    ]);
  });

  test('appends unknown statuses after the known workflow order, sorted by activity count descending', () => {
    const activities = [
      activity({ key: 'A', isDone: true, status: 'Cancelada' }),
      activity({ key: 'B', isDone: true, status: 'Rejeitada' }),
      activity({ key: 'C', isDone: true, status: 'Rejeitada' }),
      activity({ key: 'D', status: 'Em andamento' }),
    ];

    const summaries = computeStatusSummaries(activities);

    expect(summaries.map((s) => s.status)).toEqual(['Em andamento', 'Rejeitada', 'Cancelada']);
  });

  function openBug(overrides: Partial<Activity['bugs'][number]> = {}) {
    return { key: 'B-1', title: 'Bug', developer: null, status: 'Em correção', startDate: '2026-09-01', endDate: '2026-09-02', worklogEntries: [], artifact: null, labels: [], url: '', ...overrides };
  }

  test('keeps an in-progress activity under its normal status even with an open bug — matches the timeline badge, which never shows a bug-specific status', () => {
    const activities = [activity({ key: 'A', status: 'Em testes', bugs: [openBug()] })];

    const summaries = computeStatusSummaries(activities);

    expect(summaries).toEqual([{ status: 'Em testes', activities: 1, storyPoints: 5, atRisk: 0 }]);
  });

  test('still counts activities with a resolved bug ("Atendida") under their normal status', () => {
    const activities = [activity({ key: 'A', status: 'Em testes', bugs: [openBug({ status: 'Atendida' })] })];

    const summaries = computeStatusSummaries(activities);

    expect(summaries.map((s) => s.status)).toEqual(['Em testes']);
  });

  test('does not override a done activity\'s status even with an open bug', () => {
    const activities = [activity({ key: 'A', isDone: true, status: 'Atendida', bugs: [openBug()] })];

    const summaries = computeStatusSummaries(activities);

    expect(summaries.map((s) => s.status)).toEqual(['Atendida']);
  });

  test('does not override a not-started activity\'s "Ainda não iniciada" status even with an open bug', () => {
    const activities = [activity({ key: 'A', notStarted: true, status: 'Novo', bugs: [openBug()] })];

    const summaries = computeStatusSummaries(activities);

    expect(summaries.map((s) => s.status)).toEqual(['Ainda não iniciada']);
  });
});

describe('foldStatusSummariesForChart', () => {
  function summary(status: string, activities: number) {
    return { status, activities, storyPoints: 0, atRisk: 0 };
  }

  test('returns summaries unchanged when at or under the max slice count', () => {
    const summaries = [summary('A', 3), summary('B', 2)];
    expect(foldStatusSummariesForChart(summaries, 6)).toEqual(summaries);
  });

  test('folds statuses past the max slice count into a single "Outros" slice', () => {
    const summaries = [summary('A', 5), summary('B', 4), summary('C', 3), summary('D', 1)];

    const folded = foldStatusSummariesForChart(summaries, 3);

    expect(folded).toEqual([summary('A', 5), summary('B', 4), { status: 'Outros', activities: 4, storyPoints: 0, atRisk: 0 }]);
  });

  test('sums storyPoints and atRisk from the folded statuses into "Outros"', () => {
    const summaries = [
      { status: 'A', activities: 5, storyPoints: 10, atRisk: 1 },
      { status: 'B', activities: 2, storyPoints: 3, atRisk: 0 },
      { status: 'C', activities: 1, storyPoints: 2, atRisk: 1 },
    ];

    const folded = foldStatusSummariesForChart(summaries, 2);

    expect(folded).toEqual([
      { status: 'A', activities: 5, storyPoints: 10, atRisk: 1 },
      { status: 'Outros', activities: 3, storyPoints: 5, atRisk: 1 },
    ]);
  });
});

describe('topActivitiesByBugCount', () => {
  const bug = { key: 'B', title: 'x', developer: null, status: 's', startDate: '2026-09-01', endDate: '2026-09-02', worklogEntries: [], artifact: null, labels: [], url: '' };

  test('returns activities sorted by bug count descending, limited to N', () => {
    const activities = [
      activity({ key: 'A', title: 'Poucos bugs', bugs: [bug] }),
      activity({ key: 'B', title: 'Muitos bugs', bugs: [bug, bug, bug] }),
      activity({ key: 'C', title: 'Sem bugs', bugs: [] }),
    ];

    const top = topActivitiesByBugCount(activities, 2);

    expect(top).toHaveLength(2);
    expect(top[0].key).toBe('B');
    expect(top[0].bugCount).toBe(3);
    expect(top[1].key).toBe('A');
  });

  test('excludes activities with no bugs', () => {
    const activities = [activity({ key: 'A', bugs: [] })];
    expect(topActivitiesByBugCount(activities, 10)).toHaveLength(0);
  });

  test('breaks the bug count down by artifact (implementação vs requisito)', () => {
    const activities = [
      activity({
        key: 'A',
        bugs: [
          { ...bug, artifact: 'implementacao' },
          { ...bug, artifact: 'implementacao' },
          { ...bug, artifact: 'requisito' },
          { ...bug, artifact: null },
        ],
      }),
    ];

    const [top] = topActivitiesByBugCount(activities, 10);

    expect(top.bugCount).toBe(4);
    expect(top.implementacaoCount).toBe(2);
    expect(top.requisitoCount).toBe(1);
  });
});

describe('computeBugLabelSummaries', () => {
  function bug(labels: string[]) {
    return { key: 'B', title: 'x', developer: null, status: 's', startDate: '2026-09-01', endDate: '2026-09-02', worklogEntries: [], artifact: null, labels, url: '' };
  }

  test('counts one occurrence per classified label across all bugs', () => {
    const activities = [
      activity({ key: 'A', bugs: [bug(['bug_devolvido'])] }),
      activity({ key: 'B', bugs: [bug(['bug_devolvido']), bug(['bug_liberacao_nao_validada'])] }),
    ];

    const summaries = computeBugLabelSummaries(activities);

    expect(summaries).toContainEqual(expect.objectContaining({ label: 'bug_devolvido', count: 2 }));
    expect(summaries).toContainEqual(expect.objectContaining({ label: 'bug_liberacao_nao_validada', count: 1 }));
  });

  test('counts a bug with multiple classified labels once per label (not mutually exclusive)', () => {
    const activities = [activity({ key: 'A', bugs: [bug(['bug_devolvido', 'bug_prototipo_nao_atendido'])] })];

    const summaries = computeBugLabelSummaries(activities);

    expect(summaries).toContainEqual(expect.objectContaining({ label: 'bug_devolvido', count: 1 }));
    expect(summaries).toContainEqual(expect.objectContaining({ label: 'bug_prototipo_nao_atendido', count: 1 }));
  });

  test('counts bugs with no labels as "sem_classificacao"', () => {
    const activities = [activity({ key: 'A', bugs: [bug([])] })];
    expect(computeBugLabelSummaries(activities)).toEqual([{ label: 'sem_classificacao', count: 1 }]);
  });

  test('counts bugs with only non-classified labels as "sem_classificacao" once, not per label', () => {
    const activities = [activity({ key: 'A', bugs: [bug(['bug_impeditivo', 'outro_rotulo'])] })];
    expect(computeBugLabelSummaries(activities)).toEqual([{ label: 'sem_classificacao', count: 1 }]);
  });

  test('a bug with a classified and a non-classified label only counts the classified one', () => {
    const activities = [activity({ key: 'A', bugs: [bug(['bug_devolvido', 'bug_impeditivo'])] })];

    const summaries = computeBugLabelSummaries(activities);

    expect(summaries).toEqual([{ label: 'bug_devolvido', count: 1 }]);
  });

  test('sorts by count descending', () => {
    const activities = [
      activity({ key: 'A', bugs: [bug(['bug_impeditivo'])] }),
      activity({ key: 'B', bugs: [bug(['bug_devolvido']), bug(['bug_devolvido'])] }),
    ];

    const summaries = computeBugLabelSummaries(activities);

    expect(summaries[0].label).toBe('bug_devolvido');
    expect(summaries[1].label).toBe('sem_classificacao');
  });
});

describe('computeHoursSummary', () => {
  test('sums planned hours using each activity\'s own sprint hours/PF when sprints differ', () => {
    const activities = [
      activity({ key: 'A', sprintId: 'S1', storyPoints: 5 }), // 5 * 4 = 20h
      activity({ key: 'B', sprintId: 'S2', storyPoints: 5 }), // 5 * 6 = 30h
    ];
    const summary = computeHoursSummary(activities, { S1: 4, S2: 6 }, 30);
    expect(summary.plannedHours).toBe(50);
  });

  test('computes planned hours as total story points times hours per PF', () => {
    const activities = [activity({ key: 'A', storyPoints: 5 }), activity({ key: 'B', storyPoints: 3 })];
    const summary = computeHoursSummary(activities, hpf(4), 30);
    expect(summary.plannedHours).toBe(32);
  });

  test('splits planned hours between Implementação/Teste using assumedTestSharePercent', () => {
    const activities = [activity({ key: 'A', storyPoints: 10 })];
    const summary = computeHoursSummary(activities, hpf(4), 30);
    expect(summary.plannedImplHours).toBeCloseTo(28);
    expect(summary.plannedTestHours).toBeCloseTo(12);
  });

  test('computes executed hours as the sum of implLoggedHours + testLoggedHours across activities', () => {
    const activities = [
      activity({ key: 'A', implLoggedHours: 10, testLoggedHours: 4 }),
      activity({ key: 'B', implLoggedHours: 6, testLoggedHours: null }),
    ];
    const summary = computeHoursSummary(activities, hpf(4), 30);
    expect(summary.executedHours).toBe(20);
  });

  test('computes executedImplHours/executedTestHours separately', () => {
    const activities = [
      activity({ key: 'A', implLoggedHours: 10, testLoggedHours: 4 }),
      activity({ key: 'B', implLoggedHours: 6, testLoggedHours: null }),
    ];
    const summary = computeHoursSummary(activities, hpf(4), 30);
    expect(summary.executedImplHours).toBe(16);
    expect(summary.executedTestHours).toBe(4);
  });

  test('computes bug fix hours as the sum of implBugsLoggedHours across activities', () => {
    const activities = [
      activity({ key: 'A', implBugsLoggedHours: 5 }),
      activity({ key: 'B', implBugsLoggedHours: null }),
      activity({ key: 'C', implBugsLoggedHours: 2.5 }),
    ];
    const summary = computeHoursSummary(activities, hpf(4), 30);
    expect(summary.bugFixHours).toBe(7.5);
  });

  test('computes bug test hours as the sum of testBugsLoggedHours across activities', () => {
    const activities = [activity({ key: 'A', testBugsLoggedHours: 3 }), activity({ key: 'B', testBugsLoggedHours: 1.5 })];
    const summary = computeHoursSummary(activities, hpf(4), 30);
    expect(summary.bugTestHours).toBe(4.5);
  });

  test('returns zeros for an empty activity list', () => {
    const summary = computeHoursSummary([], hpf(4), 30);
    expect(summary).toEqual({
      plannedHours: 0,
      plannedImplHours: 0,
      plannedTestHours: 0,
      executedHours: 0,
      executedImplHours: 0,
      executedTestHours: 0,
      bugFixHours: 0,
      bugTestHours: 0,
    });
  });
});

describe('computeBurndown', () => {
  // Sprint padrão: 2026-09-03 (qui) a 2026-09-08 (ter) -> dias úteis 03, 04, 08
  // (pula sábado 05, domingo 06 e o feriado de 07/09 - Independência).
  const sprints = [sprintInfo()];

  test('returns null when no sprint is selected', () => {
    const activities = [activity({ storyPoints: 10 })];
    expect(computeBurndown(activities, sprints, [], '2026-09-04')).toBeNull();
  });

  test('returns null when the selected sprint id does not match any known sprint', () => {
    const activities = [activity({ storyPoints: 10 })];
    expect(computeBurndown(activities, sprints, ['unknown'], '2026-09-04')).toBeNull();
  });

  test('computes total story points and a linear ideal line from total to 0 across business days', () => {
    const activities = [activity({ storyPoints: 10 })];
    const result = computeBurndown(activities, sprints, ['7590'], '2026-09-01');
    expect(result?.totalStoryPoints).toBe(10);
    expect(result?.points.map((p) => p.date)).toEqual(['2026-09-03', '2026-09-04', '2026-09-08']);
    expect(result?.points.map((p) => p.ideal)).toEqual([10, 5, 0]);
  });

  test('leaves actual null for days after today (the future is unknown)', () => {
    const activities = [activity({ storyPoints: 10 })];
    const result = computeBurndown(activities, sprints, ['7590'], '2026-09-01');
    expect(result?.points.map((p) => p.actual)).toEqual([null, null, null]);
  });

  test('subtracts story points of activities delivered by each day from the actual remaining', () => {
    const activities = [
      activity({ key: 'A', storyPoints: 4, isDone: true, deliveredDate: '2026-09-03' }),
      activity({ key: 'B', storyPoints: 6, isDone: false, testDone: false }),
    ];
    const result = computeBurndown(activities, sprints, ['7590'], '2026-09-08');
    // total = 10; dia 03: A já entregue (-4) -> 6 restantes; dias seguintes: B nunca entregue -> continua 6.
    expect(result?.points.map((p) => p.actual)).toEqual([6, 6, 6]);
  });

  test('treats testDone (with deliveredDate) as delivered too, not just isDone', () => {
    const activities = [activity({ storyPoints: 10, isDone: false, testDone: true, deliveredDate: '2026-09-04' })];
    const result = computeBurndown(activities, sprints, ['7590'], '2026-09-08');
    expect(result?.points.map((p) => p.actual)).toEqual([10, 0, 0]);
  });

  test('treats storyPoints null as 0 in the total and in delivered sums', () => {
    const activities = [activity({ storyPoints: null, isDone: true, deliveredDate: '2026-09-03' })];
    const result = computeBurndown(activities, sprints, ['7590'], '2026-09-08');
    expect(result?.totalStoryPoints).toBe(0);
    expect(result?.points.map((p) => p.actual)).toEqual([0, 0, 0]);
  });

  test('combines multiple selected sprints into one date range and one total', () => {
    const multiSprints = [sprintInfo({ id: 'A', startDate: '2026-09-03', endDate: '2026-09-04' }), sprintInfo({ id: 'B', startDate: '2026-09-08', endDate: '2026-09-08' })];
    const activities = [activity({ storyPoints: 10 })];
    const result = computeBurndown(activities, multiSprints, ['A', 'B'], '2026-09-01');
    expect(result?.points.map((p) => p.date)).toEqual(['2026-09-03', '2026-09-04', '2026-09-08']);
  });

  test('always counts every given activity toward the total, regardless of isCarried', () => {
    const activities = [activity({ storyPoints: 7, isCarried: true })];
    const result = computeBurndown(activities, sprints, ['7590'], '2026-09-01');
    expect(result?.totalStoryPoints).toBe(7);
  });
});

describe('computeStatusCycleTime', () => {
  function segment(status: string, start: string, end: string) { return { status, start, end }; }

  test('returns all 8 cycle statuses with 0 days when there is no usable status history yet', () => {
    const result = computeStatusCycleTime([activity({ isDone: false })]);
    expect(result).toEqual([
      { status: 'Ainda não iniciada', averageDays: 0 },
      { status: 'Em andamento', averageDays: 0 },
      { status: 'Em code review', averageDays: 0 },
      { status: 'Ag. início dos testes', averageDays: 0 },
      { status: 'Em testes', averageDays: 0 },
      { status: 'Correção de bugs', averageDays: 0 },
      { status: 'Teste de bugs', averageDays: 0 },
      { status: 'Aguardando liberação', averageDays: 0 },
    ]);
  });

  test('computes the days spent in each status of a single completed story', () => {
    const activities = [activity({
      isDone: true,
      statusHistory: [
        segment('Ainda não iniciada', '2026-09-01', '2026-09-02'), // 1 dia
        segment('Em andamento', '2026-09-02', '2026-09-06'),       // 4 dias
        segment('Aguardando liberação', '2026-09-06', '2026-09-07'), // 1 dia
        segment('Concluída', '2026-09-07', '2026-09-07'),          // ignorado
      ],
    })];
    const result = computeStatusCycleTime(activities);
    expect(result.find((r) => r.status === 'Ainda não iniciada')?.averageDays).toBe(1);
    expect(result.find((r) => r.status === 'Em andamento')?.averageDays).toBe(4);
    expect(result.find((r) => r.status === 'Em code review')?.averageDays).toBe(0);
  });

  test('averages equally across stories (not weighted by story points), and only over stories that passed through each status', () => {
    const activities = [
      activity({ key: 'A', isDone: true, storyPoints: 1, statusHistory: [segment('Em andamento', '2026-09-01', '2026-09-03'), segment('Em testes', '2026-09-03', '2026-09-04')] }), // Em andamento: 2 dias
      activity({ key: 'B', isDone: true, storyPoints: 100, statusHistory: [segment('Em andamento', '2026-09-01', '2026-09-07'), segment('Em testes', '2026-09-07', '2026-09-08')] }), // Em andamento: 6 dias
    ];
    const result = computeStatusCycleTime(activities);
    // média simples dos dias (2+6)/2 = 4, não ponderada por Story Points.
    expect(result.find((r) => r.status === 'Em andamento')?.averageDays).toBeCloseTo(4);
    expect(result.find((r) => r.status === 'Em testes')?.averageDays).toBeCloseTo(1);
  });

  test('a story that skipped a status (e.g. never entered code review) does not drag down that status\'s average', () => {
    const activities = [
      activity({ key: 'A', isDone: true, statusHistory: [segment('Em code review', '2026-09-01', '2026-09-05')] }), // 4 dias
      activity({ key: 'B', isDone: true, statusHistory: [segment('Em andamento', '2026-09-01', '2026-09-02')] }), // nunca passou por code review
    ];
    const result = computeStatusCycleTime(activities);
    // média só entre quem passou por "Em code review" (só A) -> 4, não (4+0)/2=2.
    expect(result.find((r) => r.status === 'Em code review')?.averageDays).toBe(4);
  });

  test('a story still in progress contributes the statuses it already closed, but not the current (still open) one', () => {
    // Em "Em code review" agora — esse segmento ainda está em aberto (é o último da lista), não
    // conta ainda. "Ainda não iniciada" e "Em andamento" já fecharam de verdade, contam.
    const activities = [activity({
      isDone: false,
      statusHistory: [
        segment('Ainda não iniciada', '2026-09-01', '2026-09-02'), // 1 dia, fechado
        segment('Em andamento', '2026-09-02', '2026-09-05'),       // 3 dias, fechado
        segment('Em code review', '2026-09-05', '2026-09-08'),     // ainda em aberto (último segmento)
      ],
    })];
    const result = computeStatusCycleTime(activities);
    expect(result.find((r) => r.status === 'Ainda não iniciada')?.averageDays).toBe(1);
    expect(result.find((r) => r.status === 'Em andamento')?.averageDays).toBe(3);
    expect(result.find((r) => r.status === 'Em code review')?.averageDays).toBe(0);
  });

  test('testDone (Aguardando liberação) but not isDone: that current status is still open, so it does not count yet', () => {
    const activities = [activity({ isDone: false, testDone: true, statusHistory: [segment('Aguardando liberação', '2026-09-01', '2026-09-10')] })];
    const result = computeStatusCycleTime(activities);
    expect(result.every((r) => r.averageDays === 0)).toBe(true);
  });

  test('combines an in-progress story\'s closed segments with a fully completed story\'s segments in the same average', () => {
    const activities = [
      activity({ key: 'A', isDone: false, statusHistory: [segment('Em andamento', '2026-09-01', '2026-09-03'), segment('Em testes', '2026-09-03', '2026-09-05')] }), // "Em testes" ainda aberto
      activity({ key: 'B', isDone: true, statusHistory: [segment('Em andamento', '2026-09-01', '2026-09-05')] }),
    ];
    const result = computeStatusCycleTime(activities);
    // "Em andamento" fechado nas duas -> média (2+4)/2 = 3. "Em testes" só a A, e está em aberto -> 0.
    expect(result.find((r) => r.status === 'Em andamento')?.averageDays).toBe(3);
    expect(result.find((r) => r.status === 'Em testes')?.averageDays).toBe(0);
  });

  test('does not throw for a story with only a "Concluída" segment (no non-terminal history)', () => {
    const activities = [activity({ isDone: true, statusHistory: [segment('Concluída', '2026-09-01', '2026-09-01')] })];
    expect(() => computeStatusCycleTime(activities)).not.toThrow();
  });

  test('includes "Correção de bugs" and "Teste de bugs" days, in order between "Em testes" and "Aguardando liberação"', () => {
    const activities = [activity({
      isDone: true,
      statusHistory: [
        segment('Em testes', '2026-09-01', '2026-09-03'),
        segment('Correção de bugs', '2026-09-03', '2026-09-05'), // 2 dias
        segment('Teste de bugs', '2026-09-05', '2026-09-06'),    // 1 dia
        segment('Aguardando liberação', '2026-09-03', '2026-09-07'),
        segment('Concluída', '2026-09-07', '2026-09-07'),
      ],
    })];
    const result = computeStatusCycleTime(activities);
    expect(result.map((r) => r.status)).toEqual([
      'Ainda não iniciada', 'Em andamento', 'Em code review', 'Ag. início dos testes', 'Em testes', 'Correção de bugs', 'Teste de bugs', 'Aguardando liberação',
    ]);
    expect(result.find((r) => r.status === 'Correção de bugs')?.averageDays).toBe(2);
    expect(result.find((r) => r.status === 'Teste de bugs')?.averageDays).toBe(1);
  });
});

describe('computeFlowMetrics', () => {
  test('returns null lead/cycle time and sample size 0 with no completed activities', () => {
    const activities = [activity({ key: 'A', isDone: false, testDone: false })];
    const result = computeFlowMetrics(activities);
    expect(result.leadTimeAvgDays).toBeNull();
    expect(result.cycleTimeAvgDays).toBeNull();
    expect(result.sampleSize).toBe(0);
  });

  test('computes lead time (createdDate -> deliveredDate) and cycle time (startDate -> deliveredDate) for a single completed activity', () => {
    const activities = [
      activity({ key: 'A', isDone: true, createdDate: '2026-09-01', startDate: '2026-09-03', deliveredDate: '2026-09-10' }),
    ];
    const result = computeFlowMetrics(activities);
    expect(result.leadTimeAvgDays).toBe(9);
    expect(result.cycleTimeAvgDays).toBe(7);
    expect(result.sampleSize).toBe(1);
  });

  test('averages lead and cycle time across completed activities, ignoring those not completed', () => {
    const activities = [
      activity({ key: 'A', isDone: true, createdDate: '2026-09-01', startDate: '2026-09-01', deliveredDate: '2026-09-05' }), // lead 4, cycle 4
      activity({ key: 'B', testDone: true, createdDate: '2026-09-01', startDate: '2026-09-03', deliveredDate: '2026-09-09' }), // lead 8, cycle 6
      activity({ key: 'C', isDone: false, testDone: false, createdDate: '2026-09-01', startDate: '2026-09-01', deliveredDate: null }),
    ];
    const result = computeFlowMetrics(activities);
    expect(result.leadTimeAvgDays).toBe(6); // (4 + 8) / 2
    expect(result.cycleTimeAvgDays).toBe(5); // (4 + 6) / 2
    expect(result.sampleSize).toBe(2);
  });

  test('ignores completed activities without a deliveredDate', () => {
    const activities = [activity({ key: 'A', isDone: true, deliveredDate: null })];
    const result = computeFlowMetrics(activities);
    expect(result.leadTimeAvgDays).toBeNull();
    expect(result.cycleTimeAvgDays).toBeNull();
    expect(result.sampleSize).toBe(0);
  });

  test('computes throughput as completed activities per distinct sprint represented in the scope', () => {
    const activities = [
      activity({ key: 'A', sprintName: 'Sprint 1', isDone: true, deliveredDate: '2026-09-05' }),
      activity({ key: 'B', sprintName: 'Sprint 1', isDone: true, deliveredDate: '2026-09-06' }),
      activity({ key: 'C', sprintName: 'Sprint 2', isDone: true, deliveredDate: '2026-09-12' }),
      activity({ key: 'D', sprintName: 'Sprint 2', isDone: false }), // not completed, but Sprint 2 still counts in the denominator
    ];
    const result = computeFlowMetrics(activities);
    expect(result.throughputPerSprint).toBeCloseTo(3 / 2);
  });

  test('throughput is null with an empty activity list', () => {
    expect(computeFlowMetrics([]).throughputPerSprint).toBeNull();
  });

  test('throughput is 0 when there are activities in scope but none completed', () => {
    const activities = [activity({ key: 'A', sprintName: 'Sprint 1', isDone: false, testDone: false })];
    expect(computeFlowMetrics(activities).throughputPerSprint).toBe(0);
  });
});
