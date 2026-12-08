import { describe, expect, test } from 'vitest';
import {
  computeDailyHours,
  computeImplFillEndDate,
  computeOverrunDash,
  computeSprintCompletion,
  computeTestFillRange,
  dayFillRatio,
  formatConsumedPercent,
  formatFullDate,
  isSameMonth,
  formatHoursMinutes,
  formatHoursPair,
  formatStatusBreakdownTooltip,
  groupBugsByArtifact,
  groupBugsByStatus,
  groupDeadlineBadges,
  isDeveloperAvailable,
  isWorkingOnBugs,
  lastWorklogDate,
  authorsByTypeOrderedByHours,
  resolveBugResponsible,
  matchesLegendFilter,
  projectDeveloperAvailabilityDate,
  projectQueuedWindows,
  projectTestWindow,
  resolveQueuedActivities,
  shouldShowAvailabilityDate,
  resolveDeadlineRulers,
  type DeadlineRuler,
} from './TimelineView.js';
import { computeTimeline } from '../compute/timeline.js';
import type { Activity, BugSubtask, SprintInfo, WorklogEntry } from '../types.js';

function sprintInfo(overrides: Partial<SprintInfo>): SprintInfo {
  return {
    id: 'S1',
    name: 'Sprint 1',
    startDate: '2026-09-01',
    endDate: '2026-09-15',
    startDateTime: '2026-09-01T00:00:00.000-03:00',
    endDateTime: '2026-09-15T23:59:00.000-03:00',
    ...overrides,
  };
}

function entry(overrides: Partial<WorklogEntry>): WorklogEntry {
  return {
    subtaskType: 'Implementação',
    author: 'Fulano',
    date: '2026-09-10',
    hours: 4,
    comment: null,
    ...overrides,
  };
}

function activity(overrides: Partial<Activity> = {}): Activity {
  return {
    key: 'EC-1',
    url: 'https://desenv.betha.com.br/browse/EC-1',
    title: 'Atividade',
    sprintId: '7590',
    sprintName: 'ALM S09 2026 Edital',
    isCarried: false,
    developer: 'Fulano',
    tester: 'Ciclana',
    requester: 'Solicitante',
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

function bug(overrides: Partial<BugSubtask> = {}): BugSubtask {
  return {
    key: 'EC-1983',
    title: 'Bug de exemplo',
    developer: 'Fulano',
    status: 'Em correção',
    startDate: '2026-08-27',
    endDate: '2026-09-08',
    worklogEntries: [],
    artifact: null,
    labels: [],
    url: 'https://jira.example.com/browse/EC-1983',
    requester: null,
    ...overrides,
  };
}

describe('lastWorklogDate', () => {
  test('returns null when there are no entries of the given type', () => {
    const entries = [entry({ subtaskType: 'Teste', date: '2026-09-10' })];
    expect(lastWorklogDate(entries, 'Implementação')).toBeNull();
  });

  test('returns the most recent date among entries of the given type, ignoring other types', () => {
    const entries = [
      entry({ subtaskType: 'Implementação', date: '2026-09-08' }),
      entry({ subtaskType: 'Teste', date: '2026-09-12' }),
      entry({ subtaskType: 'Implementação', date: '2026-09-11' }),
      entry({ subtaskType: 'Bug', date: '2026-09-13' }),
    ];
    expect(lastWorklogDate(entries, 'Implementação')).toBe('2026-09-11');
  });
});

describe('authorsByTypeOrderedByHours', () => {
  test('returns empty array when there are no entries of the given type', () => {
    const entries = [entry({ subtaskType: 'Teste', author: 'Fulano' })];
    expect(authorsByTypeOrderedByHours(entries, 'Implementação')).toEqual([]);
  });

  test('deduplicates an author who logged more than one entry of that type', () => {
    const entries = [
      entry({ subtaskType: 'Implementação', author: 'Fulano', hours: 2 }),
      entry({ subtaskType: 'Implementação', author: 'Fulano', hours: 3 }),
    ];
    expect(authorsByTypeOrderedByHours(entries, 'Implementação')).toEqual(['Fulano']);
  });

  test('orders distinct authors by total hours logged on that type, descending', () => {
    const entries = [
      entry({ subtaskType: 'Implementação', author: 'Pouco', hours: 1 }),
      entry({ subtaskType: 'Implementação', author: 'Muito', hours: 5 }),
      entry({ subtaskType: 'Implementação', author: 'Muito', hours: 2 }),
      entry({ subtaskType: 'Teste', author: 'ForaDoTipo', hours: 99 }),
    ];
    expect(authorsByTypeOrderedByHours(entries, 'Implementação')).toEqual(['Muito', 'Pouco']);
  });

  test('finds the max date regardless of array order', () => {
    const entries = [
      entry({ subtaskType: 'Implementação', date: '2026-09-05' }),
      entry({ subtaskType: 'Implementação', date: '2026-09-20' }),
      entry({ subtaskType: 'Implementação', date: '2026-09-15' }),
    ];
    expect(lastWorklogDate(entries, 'Implementação')).toBe('2026-09-20');
  });
});

describe('resolveBugResponsible', () => {
  test('returns null when the bug has no developer (assignee) at all', () => {
    expect(resolveBugResponsible(bug({ developer: null }), 'Ciclana')).toBeNull();
  });

  test('keeps the bug developer as-is when it is not the activity tester', () => {
    const b = bug({ developer: 'Fulano', worklogEntries: [entry({ subtaskType: 'Bug', author: 'Fulano' })] });
    expect(resolveBugResponsible(b, 'Ciclana')).toBe('Fulano');
  });

  test('real case: bug.developer is the activity tester (assignee ≠ who fixed it) — picks the other worklog author instead', () => {
    const b = bug({
      developer: 'Fernanda',
      worklogEntries: [entry({ subtaskType: 'Bug', author: 'Patrick', hours: 0.15 })],
    });
    expect(resolveBugResponsible(b, 'Fernanda')).toBe('Patrick');
  });

  test('picks the worklog author with the most hours when more than one person besides the tester logged time', () => {
    const b = bug({
      developer: 'Fernanda',
      worklogEntries: [
        entry({ subtaskType: 'Bug', author: 'Paulo', hours: 3 }),
        entry({ subtaskType: 'Bug', author: 'Patrick', hours: 1 }),
      ],
    });
    expect(resolveBugResponsible(b, 'Fernanda')).toBe('Paulo');
  });

  test('falls back to the original developer (the tester) when nobody else logged time on the bug', () => {
    const b = bug({ developer: 'Fernanda', worklogEntries: [entry({ subtaskType: 'Bug', author: 'Fernanda' })] });
    expect(resolveBugResponsible(b, 'Fernanda')).toBe('Fernanda');
  });

  test('falls back to the original developer when there is no activity tester to exclude', () => {
    const b = bug({ developer: 'Fernanda', worklogEntries: [entry({ subtaskType: 'Bug', author: 'Patrick' })] });
    expect(resolveBugResponsible(b, null)).toBe('Fernanda');
  });
});

describe('computeImplFillEndDate', () => {
  const implWindow = { start: '2026-09-04', end: '2026-09-14' };

  test('returns null when there is no impl window', () => {
    expect(
      computeImplFillEndDate({
        implWindow: null,
        implPhaseDone: false,
        lastImplWorklogDate: null,
        firstTestWorklogDate: null,
        isDone: false,
        deliveredDate: null,
        today: '2026-09-15',
      }),
    ).toBeNull();
  });

  test('stops at the last real implementation worklog once the phase is done, even if today is later', () => {
    expect(
      computeImplFillEndDate({
        implWindow,
        implPhaseDone: true,
        lastImplWorklogDate: '2026-09-11',
        firstTestWorklogDate: null,
        isDone: false,
        deliveredDate: null,
        today: '2026-09-15',
      }),
    ).toBe('2026-09-11');
  });

  test('falls back to the window start when the phase is done but has no logged worklog', () => {
    expect(
      computeImplFillEndDate({
        implWindow,
        implPhaseDone: true,
        lastImplWorklogDate: null,
        firstTestWorklogDate: null,
        isDone: false,
        deliveredDate: null,
        today: '2026-09-15',
      }),
    ).toBe(implWindow.start);
  });

  test('keeps growing to today while the phase is still in progress', () => {
    expect(
      computeImplFillEndDate({
        implWindow,
        implPhaseDone: false,
        lastImplWorklogDate: null,
        firstTestWorklogDate: null,
        isDone: false,
        deliveredDate: null,
        today: '2026-09-12',
      }),
    ).toBe('2026-09-12');
  });

  test('stops at the first test worklog date when testing already started before the phase is marked done', () => {
    expect(
      computeImplFillEndDate({
        implWindow,
        implPhaseDone: false,
        lastImplWorklogDate: null,
        firstTestWorklogDate: '2026-09-13',
        isDone: false,
        deliveredDate: null,
        today: '2026-09-15',
      }),
    ).toBe('2026-09-13');
  });

  test('never goes earlier than the window start', () => {
    expect(
      computeImplFillEndDate({
        implWindow,
        implPhaseDone: false,
        lastImplWorklogDate: null,
        firstTestWorklogDate: '2026-09-01',
        isDone: false,
        deliveredDate: null,
        today: '2026-09-15',
      }),
    ).toBe(implWindow.start);
  });
});

describe('computeDailyHours', () => {
  test('buckets Implementação and Teste worklog entries by date into their own maps', () => {
    const { implHoursByDate, testHoursByDate } = computeDailyHours(
      activity({
        worklogEntries: [
          entry({ subtaskType: 'Implementação', date: '2026-09-08', hours: 4 }),
          entry({ subtaskType: 'Teste', date: '2026-09-09', hours: 2 }),
        ],
      }),
    );
    expect(implHoursByDate.get('2026-09-08')).toBe(4);
    expect(testHoursByDate.get('2026-09-09')).toBe(2);
  });

  // Apontamentos em bugs agora contam à parte (campo "Bugs (h)"), não entram mais nem em
  // Implementação nem em Teste — nem mesmo os do próprio tester, que antes contavam como Teste.
  test('excludes Bug worklog entries entirely, regardless of who logged them', () => {
    const { implHoursByDate, testHoursByDate } = computeDailyHours(
      activity({
        tester: 'Ciclana',
        worklogEntries: [
          entry({ subtaskType: 'Bug', author: 'Fulano', date: '2026-09-08', hours: 2 }),
          entry({ subtaskType: 'Bug', author: 'Ciclana', date: '2026-09-08', hours: 1.5 }),
        ],
      }),
    );
    expect(implHoursByDate.get('2026-09-08')).toBeUndefined();
    expect(testHoursByDate.get('2026-09-08')).toBeUndefined();
  });

  test('sums multiple entries of the same subtask type on the same date', () => {
    const { implHoursByDate } = computeDailyHours(
      activity({
        worklogEntries: [
          entry({ subtaskType: 'Implementação', author: 'Fulano', date: '2026-09-08', hours: 2 }),
          entry({ subtaskType: 'Implementação', author: 'Beltrano', date: '2026-09-08', hours: 3 }),
        ],
      }),
    );
    expect(implHoursByDate.get('2026-09-08')).toBe(5);
  });
});

describe('formatConsumedPercent', () => {
  test('formats the ratio of logged to estimated hours, rounded, as a percentage', () => {
    expect(formatConsumedPercent(33 + 19 / 60, 45.5)).toBe('73%');
  });

  test('can exceed 100% when more was logged than estimated', () => {
    expect(formatConsumedPercent(50, 40)).toBe('125%');
  });

  test('returns null when nothing was logged yet', () => {
    expect(formatConsumedPercent(null, 45.5)).toBeNull();
  });

  test('returns null when there is no estimate', () => {
    expect(formatConsumedPercent(10, null)).toBeNull();
  });

  test('returns null when the estimate is zero, to avoid dividing by zero', () => {
    expect(formatConsumedPercent(10, 0)).toBeNull();
  });

  test('returns 0% when logged is zero but there is an estimate — live from day one, no need to wait for completion', () => {
    expect(formatConsumedPercent(0, 45.5)).toBe('0%');
  });
});

describe('formatHoursMinutes', () => {
  test('formats a whole number of hours as "Xh"', () => {
    expect(formatHoursMinutes(4)).toBe('4h');
  });

  test('formats a fractional hour as "XhMM"', () => {
    expect(formatHoursMinutes(4.5)).toBe('4h30');
  });

  test('pads minutes below 10 with a leading zero', () => {
    expect(formatHoursMinutes(4 + 5 / 60)).toBe('4h05');
  });
});

describe('formatHoursPair', () => {
  test('formats "apontado / previsto" when both are known', () => {
    expect(formatHoursPair(4, 8)).toBe('4h / 8h');
  });

  test('uses "—" on the logged side when null', () => {
    expect(formatHoursPair(null, 8)).toBe('— / 8h');
  });

  test('uses "—" on the estimated side when null', () => {
    expect(formatHoursPair(4, null)).toBe('4h / —');
  });

  test('returns a single "—" when both sides are null', () => {
    expect(formatHoursPair(null, null)).toBe('—');
  });
});

describe('dayFillRatio', () => {
  test('returns the fraction of the day worked, e.g. 4h logged out of a 6.5h day', () => {
    expect(dayFillRatio(4, 6.5)).toBeCloseTo(4 / 6.5, 10);
  });

  test('returns 0 when nothing was logged', () => {
    expect(dayFillRatio(0, 6.5)).toBe(0);
  });

  test('clamps at 1 when logged hours exceed a full day', () => {
    expect(dayFillRatio(10, 6.5)).toBe(1);
  });

  test('treats a zero-length day as fully worked whenever any hours were logged', () => {
    expect(dayFillRatio(2, 0)).toBe(1);
  });

  test('treats a zero-length day with no hours logged as empty', () => {
    expect(dayFillRatio(0, 0)).toBe(0);
  });
});

describe('projectTestWindow', () => {
  test('returns null when there is no test window', () => {
    expect(projectTestWindow({ testWindow: null, testHasRealProgress: false, implPhaseDone: true, today: '2026-09-15' })).toBeNull();
  });

  test('leaves the window untouched once testing has real progress, even if its start is in the past', () => {
    const testWindow = { start: '2026-09-10', end: '2026-09-11' };
    expect(projectTestWindow({ testWindow, testHasRealProgress: true, implPhaseDone: true, today: '2026-09-15' })).toEqual(testWindow);
  });

  test('leaves the window untouched when its predicted start has not arrived yet', () => {
    const testWindow = { start: '2026-09-17', end: '2026-09-18' };
    expect(projectTestWindow({ testWindow, testHasRealProgress: false, implPhaseDone: true, today: '2026-09-15' })).toEqual(testWindow);
  });

  test('projects the window to start today (a business day) when implementation is already done and testing has not started', () => {
    const testWindow = { start: '2026-09-10', end: '2026-09-11' };
    expect(projectTestWindow({ testWindow, testHasRealProgress: false, implPhaseDone: true, today: '2026-09-15' })).toEqual({
      start: '2026-09-15',
      end: '2026-09-16',
    });
  });

  test('projects the window to start on the next business day when today falls on a weekend, implementation already done', () => {
    const testWindow = { start: '2026-09-10', end: '2026-09-11' };
    expect(projectTestWindow({ testWindow, testHasRealProgress: false, implPhaseDone: true, today: '2026-09-12' })).toEqual({
      start: '2026-09-14',
      end: '2026-09-15',
    });
  });

  test('projects the window to start tomorrow (not today) when implementation is still open, since testing cannot start the same day', () => {
    const testWindow = { start: '2026-09-10', end: '2026-09-11' };
    expect(projectTestWindow({ testWindow, testHasRealProgress: false, implPhaseDone: false, today: '2026-09-15' })).toEqual({
      start: '2026-09-16',
      end: '2026-09-17',
    });
  });

  test('skips the weekend when projecting to tomorrow, implementation still open', () => {
    const testWindow = { start: '2026-09-10', end: '2026-09-11' };
    expect(projectTestWindow({ testWindow, testHasRealProgress: false, implPhaseDone: false, today: '2026-09-11' })).toEqual({
      start: '2026-09-14',
      end: '2026-09-15',
    });
  });
});

describe('computeTestFillRange', () => {
  const testWindow = { start: '2026-08-26', end: '2026-08-27' };

  test('returns null when there is no test window', () => {
    expect(
      computeTestFillRange({
        testWindow: null,
        firstTestWorklogDate: null,
        testHasLoggedHours: false,
        testPhaseDone: false,
        isDone: false,
        testDone: false,
        deliveredDate: null,
        today: '2026-09-15',
      }),
    ).toBeNull();
  });

  test('grows from the first test worklog to today while still in progress', () => {
    expect(
      computeTestFillRange({
        testWindow,
        firstTestWorklogDate: '2026-09-01',
        testHasLoggedHours: true,
        testPhaseDone: false,
        isDone: false,
        testDone: false,
        deliveredDate: null,
        today: '2026-09-15',
      }),
    ).toEqual({ start: '2026-09-01', end: '2026-09-15' });
  });

  test('stops at the delivered date once done, when real hours were logged', () => {
    expect(
      computeTestFillRange({
        testWindow,
        firstTestWorklogDate: '2026-09-01',
        testHasLoggedHours: true,
        testPhaseDone: true,
        isDone: false,
        testDone: true,
        deliveredDate: '2026-09-08',
        today: '2026-09-15',
      }),
    ).toEqual({ start: '2026-09-01', end: '2026-09-08' });
  });

  // Bug real: COM-66358/COM-66089 têm a subtarefa de Teste "Atendida" (testDone) mas ZERO horas
  // apontadas (ninguém logou tempo nela) — a barra virava um bloco sólido enorme, do início previsto
  // (semanas atrás) até a entrega, como se o teste tivesse ocupado todo esse período.
  test('collapses to a single point at the delivered date when the subtask is done but has no real logged hours', () => {
    expect(
      computeTestFillRange({
        testWindow,
        firstTestWorklogDate: null,
        testHasLoggedHours: false,
        testPhaseDone: true,
        isDone: false,
        testDone: true,
        deliveredDate: '2026-09-08',
        today: '2026-09-15',
      }),
    ).toEqual({ start: '2026-09-08', end: '2026-09-08' });
  });

  test('falls back to the predicted window start when done-without-hours has no delivered date either', () => {
    expect(
      computeTestFillRange({
        testWindow,
        firstTestWorklogDate: null,
        testHasLoggedHours: false,
        testPhaseDone: true,
        isDone: false,
        testDone: true,
        deliveredDate: null,
        today: '2026-09-15',
      }),
    ).toEqual({ start: '2026-08-26', end: '2026-08-26' });
  });

  test('falls back to the predicted window start for the first-worklog date when hours came only from bug entries', () => {
    expect(
      computeTestFillRange({
        testWindow,
        firstTestWorklogDate: null,
        testHasLoggedHours: true,
        testPhaseDone: false,
        isDone: false,
        testDone: false,
        deliveredDate: null,
        today: '2026-09-15',
      }),
    ).toEqual({ start: '2026-08-26', end: '2026-09-15' });
  });

  test('has not started yet: no real progress and no logged hours', () => {
    expect(
      computeTestFillRange({
        testWindow,
        firstTestWorklogDate: null,
        testHasLoggedHours: false,
        testPhaseDone: false,
        isDone: false,
        testDone: false,
        deliveredDate: null,
        today: '2026-09-15',
      }),
    ).toEqual({ start: '2026-08-26', end: '2026-08-26' });
  });
});

describe('isDeveloperAvailable', () => {
  test('true when every activity has its Implementação done', () => {
    expect(isDeveloperAvailable([activity({ implDone: true }), activity({ implDone: true, isDone: true })])).toBe(true);
  });

  test('true via isDone even when implDone is false (e.g. a legacy/edge-case record)', () => {
    expect(isDeveloperAvailable([activity({ implDone: false, isDone: true })])).toBe(true);
  });

  test('false when any activity still has Implementação open', () => {
    expect(isDeveloperAvailable([activity({ implDone: true }), activity({ implDone: false })])).toBe(false);
  });

  test('false for an empty list — no activities means nothing to confirm as done', () => {
    expect(isDeveloperAvailable([])).toBe(false);
  });
});

describe('projectDeveloperAvailabilityDate', () => {
  test('null when the dev has nothing pending (already available)', () => {
    expect(projectDeveloperAvailabilityDate([activity({ implDone: true })], '2026-09-01', 8)).toBeNull();
  });

  test('null for an empty list', () => {
    expect(projectDeveloperAvailabilityDate([], '2026-09-01', 8)).toBeNull();
  });

  test('tomorrow when the pending activity has no implWindow at all (e.g. missing storyPoints)', () => {
    const pending = activity({ implDone: false, implWindow: null });
    // 2026-09-01 é terça — amanhã é 2026-09-02.
    expect(projectDeveloperAvailabilityDate([pending], '2026-09-01', 8)).toBe('2026-09-02');
  });

  test("uses the pending activity's own implWindow.end directly when it lands AFTER tomorrow — real case: Thiago/COM-66165, implWindow.end 17/11 (not the hours-remaining projection, which overshot to 19/11)", () => {
    const pending = activity({ implDone: false, implWindow: { start: '2026-11-09', end: '2026-11-17' } });
    expect(projectDeveloperAvailabilityDate([pending], '2026-11-12', 8)).toBe('2026-11-17');
  });

  test('floors at TOMORROW when the pending activity is overdue and its implWindow.end already fell in the past — real case: Moises/COM-66958, implWindow.end 16/10 while today is 12/11', () => {
    const pending = activity({ implDone: false, implWindow: { start: '2026-10-15', end: '2026-10-16' } });
    expect(projectDeveloperAvailabilityDate([pending], '2026-11-12', 8)).toBe('2026-11-13');
  });

  test('takes the LATEST implWindow.end across every pending activity, skipping done ones — real case: Alício with 3 overdue activities, all implWindow.end in the past, still floors at tomorrow', () => {
    const pendingA = activity({ key: 'A', implDone: false, implWindow: { start: '2026-10-22', end: '2026-11-03' } });
    const pendingB = activity({ key: 'B', implDone: false, implWindow: { start: '2026-10-29', end: '2026-11-04' } });
    const pendingC = activity({ key: 'C', implDone: false, implWindow: { start: '2026-11-06', end: '2026-11-09' } });
    const done = activity({ key: 'D', implDone: true, implWindow: { start: '2026-01-01', end: '2026-12-31' } });
    expect(projectDeveloperAvailabilityDate([pendingA, pendingB, pendingC, done], '2026-11-12', 8)).toBe('2026-11-13');
  });

  test('implWindow.end landing exactly on TODAY still floors at tomorrow — real case: Guilherme/COM-68467, implWindow.end 12/11 == today', () => {
    const pending = activity({ implDone: false, implWindow: { start: '2026-11-06', end: '2026-11-12' } });
    expect(projectDeveloperAvailabilityDate([pending], '2026-11-12', 8)).toBe('2026-11-13');
  });

  test('skips weekend and holiday when flooring at tomorrow', () => {
    const pending = activity({ implDone: false, implWindow: null });
    // Sexta 2026-09-04 -> amanhã pula sáb/dom e o feriado 2026-09-07, cai em 2026-09-08.
    expect(projectDeveloperAvailabilityDate([pending], '2026-09-04', 8)).toBe('2026-09-08');
  });

  test('projects from the next business day when today falls on a weekend', () => {
    const pending = activity({ implDone: false, implWindow: null });
    expect(projectDeveloperAvailabilityDate([pending], '2026-09-05', 8)).toBe('2026-09-08');
  });

  test('excludes notStarted activities from the pending list, even if one somehow carries an implWindow', () => {
    const queued = activity({ notStarted: true, implDone: false, implWindow: { start: '2026-09-01', end: '2026-12-31' } });
    expect(projectDeveloperAvailabilityDate([queued], '2026-09-01', 8)).toBeNull();
  });
});

describe('shouldShowAvailabilityDate', () => {
  test('false when the dev is already available', () => {
    expect(shouldShowAvailabilityDate('Fulano', true)).toBe(false);
  });

  test('false for the "sem dev" placeholder ("-"), even when not available', () => {
    expect(shouldShowAvailabilityDate('-', false)).toBe(false);
  });

  test('true for a real dev name that is not available', () => {
    expect(shouldShowAvailabilityDate('Fulano', false)).toBe(true);
  });
});

describe('resolveQueuedActivities', () => {
  test('returns an empty array when the developer has no notStarted activity', () => {
    expect(resolveQueuedActivities([activity({ notStarted: false })])).toEqual([]);
  });

  test('returns the only notStarted activity when there is just one', () => {
    const a = activity({ key: 'A', notStarted: true, createdDate: '2026-09-01' });
    expect(resolveQueuedActivities([a])).toEqual([a]);
  });

  test('orders by earliest-created first (FIFO)', () => {
    const older = activity({ key: 'A', notStarted: true, createdDate: '2026-09-01' });
    const newer = activity({ key: 'B', notStarted: true, createdDate: '2026-09-05' });
    expect(resolveQueuedActivities([newer, older]).map((a) => a.key)).toEqual(['A', 'B']);
  });

  test('does NOT push an old notStarted activity to the back just because the dev already started something created later (real case: backlog tickets can be years older than whatever the dev is currently working on — treating that as "queue jumping" inverted the order to newest-first for stale backlog items)', () => {
    const oldQueued = activity({ key: 'OLD', notStarted: true, createdDate: '2024-04-25' });
    const midQueued = activity({ key: 'MID', notStarted: true, createdDate: '2025-09-04' });
    const newQueued = activity({ key: 'NEW', notStarted: true, createdDate: '2026-10-05' });
    const started = activity({ key: 'S', notStarted: false, createdDate: '2026-09-03' });
    expect(resolveQueuedActivities([newQueued, started, oldQueued, midQueued]).map((a) => a.key)).toEqual(['OLD', 'MID', 'NEW']);
  });

  test('two notStarted activities with the exact same createdDate keep the order they arrive in, not key order (real case: Jira can return several stories created the same day)', () => {
    const b = activity({ key: 'COM-66037', notStarted: true, createdDate: '2026-08-12' });
    const a = activity({ key: 'COM-66044', notStarted: true, createdDate: '2026-08-12' });
    const c = activity({ key: 'COM-66036', notStarted: true, createdDate: '2026-08-12' });
    expect(resolveQueuedActivities([b, a, c]).map((x) => x.key)).toEqual(['COM-66037', 'COM-66044', 'COM-66036']);
  });
});

describe('projectQueuedWindows', () => {
  test('empty array when the developer has no notStarted activity in queue', () => {
    expect(projectQueuedWindows([activity({ notStarted: false, implDone: true })], '2026-11-12', 8, { S1: 4 })).toEqual([]);
  });

  test('anchors on TODAY when the developer is already fully available (no in-progress Impl. work to anchor on) — the queue still projects even for a dev with nothing in progress', () => {
    const queued = activity({ key: 'Q', notStarted: true, storyPoints: 16, createdDate: '2026-09-01', sprintId: 'S9' });
    const done = activity({ key: 'D', notStarted: false, implDone: true, implEstimatedHours: 40, implLoggedHours: 40 });
    const today = '2026-11-12'; // quinta-feira, dia útil
    const hoursPerDay = 6.5;
    const hoursPerPfBySprintId = { S9: 4 };
    const result = projectQueuedWindows([queued, done], today, hoursPerDay, hoursPerPfBySprintId);
    const expectedWindow = computeTimeline(16, today, 4, hoursPerDay).impl;
    expect(result).toEqual([{ activityKey: 'Q', window: expectedWindow }]);
  });

  test('anchors on the next business day (not today) when the developer is fully available and today is a weekend/holiday', () => {
    const queued = activity({ key: 'Q', notStarted: true, storyPoints: 16, createdDate: '2026-09-01', sprintId: 'S9' });
    const today = '2026-11-14'; // sábado
    const hoursPerDay = 6.5;
    const hoursPerPfBySprintId = { S9: 4 };
    const result = projectQueuedWindows([queued], today, hoursPerDay, hoursPerPfBySprintId);
    const expectedWindow = computeTimeline(16, '2026-11-16', 4, hoursPerDay).impl; // segunda-feira
    expect(result).toEqual([{ activityKey: 'Q', window: expectedWindow }]);
  });

  test('anchors on TOMORROW when a single in-progress activity has no implWindow to go by', () => {
    const inProgress = activity({ key: 'P', notStarted: false, implDone: false, implWindow: null });
    const queued = activity({ key: 'Q', notStarted: true, storyPoints: 16, createdDate: '2026-09-01', sprintId: 'S9' });
    const today = '2026-11-12'; // quinta-feira
    const hoursPerDay = 6.5;
    const hoursPerPfBySprintId = { S9: 4 };
    const result = projectQueuedWindows([inProgress, queued], today, hoursPerDay, hoursPerPfBySprintId);
    const expectedWindow = computeTimeline(16, '2026-11-13', 4, hoursPerDay).impl; // sexta-feira
    expect(result).toEqual([{ activityKey: 'Q', window: expectedWindow }]);
  });

  test("anchors on the in-progress activity's own implWindow.end when it lands AFTER tomorrow — real case: Thiago/COM-66165, implWindow.end 17/11", () => {
    const inProgress = activity({ key: 'P', notStarted: false, implDone: false, implWindow: { start: '2026-11-09', end: '2026-11-17' } });
    const queued = activity({ key: 'Q', notStarted: true, storyPoints: 16, createdDate: '2026-09-01', sprintId: 'S9' });
    const today = '2026-11-12'; // quinta-feira
    const hoursPerDay = 6.5;
    const hoursPerPfBySprintId = { S9: 4 };
    const result = projectQueuedWindows([inProgress, queued], today, hoursPerDay, hoursPerPfBySprintId);
    const expectedWindow = computeTimeline(16, '2026-11-17', 4, hoursPerDay).impl;
    expect(result).toEqual([{ activityKey: 'Q', window: expectedWindow }]);
  });

  test('real case: an overdue in-progress activity whose implWindow.end already fell in the past still anchors the queue on TOMORROW — real case: Moises/COM-66958, implWindow.end 16/10 while today is 12/11', () => {
    const overdue = activity({ key: 'COM-66958', notStarted: false, implDone: false, implWindow: { start: '2026-10-15', end: '2026-10-16' } });
    const queued = activity({ key: 'COM-42109', notStarted: true, storyPoints: 7, createdDate: '2024-04-25', sprintId: 'S9' });
    const today = '2026-11-12'; // quinta-feira
    const hoursPerDay = 6.5;
    const hoursPerPfBySprintId = { S9: 4 };
    const result = projectQueuedWindows([overdue, queued], today, hoursPerDay, hoursPerPfBySprintId);
    const expectedWindow = computeTimeline(7, '2026-11-13', 4, hoursPerDay).impl; // sexta-feira
    expect(result).toEqual([{ activityKey: 'COM-42109', window: expectedWindow }]);
  });

  test('takes the LATEST implWindow.end across every in-progress activity — real case: Alício with 3 overdue/near-done activities, all with implWindow.end in the past, still anchors on tomorrow', () => {
    const inProgressA = activity({ key: 'A', notStarted: false, implDone: false, implWindow: { start: '2026-10-22', end: '2026-11-03' } });
    const inProgressB = activity({ key: 'B', notStarted: false, implDone: false, implWindow: { start: '2026-10-29', end: '2026-11-04' } });
    const inProgressC = activity({ key: 'C', notStarted: false, implDone: false, implWindow: { start: '2026-11-06', end: '2026-11-09' } });
    const queued = activity({ key: 'Q', notStarted: true, storyPoints: 19, createdDate: '2026-10-27', sprintId: 'S9' });
    const today = '2026-11-12'; // quinta-feira
    const hoursPerDay = 6.5;
    const hoursPerPfBySprintId = { S9: 4 };
    const result = projectQueuedWindows([inProgressA, inProgressB, inProgressC, queued], today, hoursPerDay, hoursPerPfBySprintId);
    const expectedWindow = computeTimeline(19, '2026-11-13', 4, hoursPerDay).impl; // sexta-feira
    expect(result).toEqual([{ activityKey: 'Q', window: expectedWindow }]);
  });

  test('projects the WHOLE queue in sequence — each activity starts right where the previous one ends', () => {
    const inProgress = activity({ key: 'P', notStarted: false, implDone: false, implEstimatedHours: 40, implLoggedHours: 10 });
    const first = activity({ key: 'Q1', notStarted: true, storyPoints: 16, createdDate: '2026-09-01', sprintId: 'S9' });
    const second = activity({ key: 'Q2', notStarted: true, storyPoints: 3.5, createdDate: '2026-09-02', sprintId: 'S9' });
    const today = '2026-11-12'; // quinta-feira
    const hoursPerDay = 6.5;
    const hoursPerPfBySprintId = { S9: 4 };
    const result = projectQueuedWindows([inProgress, first, second], today, hoursPerDay, hoursPerPfBySprintId);
    const firstWindow = computeTimeline(16, '2026-11-13', 4, hoursPerDay).impl;
    const secondWindow = computeTimeline(3.5, firstWindow.end, 4, hoursPerDay).impl;
    expect(result).toEqual([
      { activityKey: 'Q1', window: firstWindow },
      { activityKey: 'Q2', window: secondWindow },
    ]);
  });

  test('a queued activity without storyPoints is skipped (no entry), and does not advance the anchor for the next one', () => {
    const inProgress = activity({ key: 'P', notStarted: false, implDone: false, implEstimatedHours: 40, implLoggedHours: 10 });
    const noEstimate = activity({ key: 'Q1', notStarted: true, storyPoints: null, createdDate: '2026-09-01', sprintId: 'S9' });
    const second = activity({ key: 'Q2', notStarted: true, storyPoints: 3.5, createdDate: '2026-09-02', sprintId: 'S9' });
    const today = '2026-11-12'; // quinta-feira
    const hoursPerDay = 6.5;
    const hoursPerPfBySprintId = { S9: 4 };
    const result = projectQueuedWindows([inProgress, noEstimate, second], today, hoursPerDay, hoursPerPfBySprintId);
    const secondWindow = computeTimeline(3.5, '2026-11-13', 4, hoursPerDay).impl;
    expect(result).toEqual([{ activityKey: 'Q2', window: secondWindow }]);
  });
});

describe('isWorkingOnBugs', () => {
  test('true when an unresolved bug is assigned to the developer, in any activity', () => {
    const activities = [activity({ bugs: [bug({ developer: 'Fulano', status: 'Em correção' })] })];
    expect(isWorkingOnBugs('Fulano', activities)).toBe(true);
  });

  test('false when the developer has no bugs at all', () => {
    const activities = [activity({ bugs: [] })];
    expect(isWorkingOnBugs('Fulano', activities)).toBe(false);
  });

  test('false when the developer\'s bugs are all resolved (Atendida)', () => {
    const activities = [activity({ bugs: [bug({ developer: 'Fulano', status: 'Atendida' })] })];
    expect(isWorkingOnBugs('Fulano', activities)).toBe(false);
  });

  test('false when the unresolved bug belongs to someone else', () => {
    const activities = [activity({ bugs: [bug({ developer: 'Beltrano', status: 'Em correção' })] })];
    expect(isWorkingOnBugs('Fulano', activities)).toBe(false);
  });

  test('finds a bug on an activity that is not even "owned" by this developer — scans across all given activities', () => {
    const activities = [activity({ developer: 'Beltrano', bugs: [bug({ developer: 'Fulano', status: 'Em correção' })] })];
    expect(isWorkingOnBugs('Fulano', activities)).toBe(true);
  });
});

describe('matchesLegendFilter', () => {
  test('shows everything when no legend filter is active', () => {
    expect(matchesLegendFilter(activity(), { bugOnly: false, atrasoOnly: false })).toBe(true);
  });

  test('bugOnly hides activities with no bugs', () => {
    expect(matchesLegendFilter(activity({ bugs: [] }), { bugOnly: true, atrasoOnly: false })).toBe(false);
  });

  test('bugOnly keeps activities that have at least one bug', () => {
    expect(matchesLegendFilter(activity({ bugs: [bug()] }), { bugOnly: true, atrasoOnly: false })).toBe(true);
  });

  test('atrasoOnly hides activities that are not overdue', () => {
    expect(matchesLegendFilter(activity({ isOverdue: false }), { bugOnly: false, atrasoOnly: true })).toBe(false);
  });

  test('atrasoOnly keeps activities that are overdue', () => {
    expect(matchesLegendFilter(activity({ isOverdue: true }), { bugOnly: false, atrasoOnly: true })).toBe(true);
  });

  test('combines bugOnly and atrasoOnly as AND — requires both to pass', () => {
    const overdueNoBugs = activity({ isOverdue: true, bugs: [] });
    const bugsNotOverdue = activity({ isOverdue: false, bugs: [bug()] });
    const both = activity({ isOverdue: true, bugs: [bug()] });
    const filters = { bugOnly: true, atrasoOnly: true };
    expect(matchesLegendFilter(overdueNoBugs, filters)).toBe(false);
    expect(matchesLegendFilter(bugsNotOverdue, filters)).toBe(false);
    expect(matchesLegendFilter(both, filters)).toBe(true);
  });

  test('addedLateOnly hides activities not flagged as addedAfterSprintStart', () => {
    expect(
      matchesLegendFilter(activity({ addedAfterSprintStart: false }), { bugOnly: false, atrasoOnly: false, addedLateOnly: true }),
    ).toBe(false);
  });

  test('addedLateOnly keeps activities flagged as addedAfterSprintStart', () => {
    expect(
      matchesLegendFilter(activity({ addedAfterSprintStart: true }), { bugOnly: false, atrasoOnly: false, addedLateOnly: true }),
    ).toBe(true);
  });

  test('addedLateOnly combines with the other filters as AND', () => {
    const lateNotOverdue = activity({ addedAfterSprintStart: true, isOverdue: false });
    const overdueNotLate = activity({ addedAfterSprintStart: false, isOverdue: true });
    const both = activity({ addedAfterSprintStart: true, isOverdue: true });
    const filters = { bugOnly: false, atrasoOnly: true, addedLateOnly: true };
    expect(matchesLegendFilter(lateNotOverdue, filters)).toBe(false);
    expect(matchesLegendFilter(overdueNotLate, filters)).toBe(false);
    expect(matchesLegendFilter(both, filters)).toBe(true);
  });

  test('earlyDeliveryOnly hides activities not flagged as earlyDelivery', () => {
    expect(
      matchesLegendFilter(activity({ earlyDelivery: false }), { bugOnly: false, atrasoOnly: false, earlyDeliveryOnly: true }),
    ).toBe(false);
  });

  test('earlyDeliveryOnly keeps activities flagged as earlyDelivery', () => {
    expect(
      matchesLegendFilter(activity({ earlyDelivery: true }), { bugOnly: false, atrasoOnly: false, earlyDeliveryOnly: true }),
    ).toBe(true);
  });

  test('earlyDeliveryOnly combines with the other filters as AND', () => {
    const earlyNotOverdue = activity({ earlyDelivery: true, isOverdue: false });
    const overdueNotEarly = activity({ earlyDelivery: false, isOverdue: true });
    const both = activity({ earlyDelivery: true, isOverdue: true });
    const filters = { bugOnly: false, atrasoOnly: true, earlyDeliveryOnly: true };
    expect(matchesLegendFilter(earlyNotOverdue, filters)).toBe(false);
    expect(matchesLegendFilter(overdueNotEarly, filters)).toBe(false);
    expect(matchesLegendFilter(both, filters)).toBe(true);
  });

  test('myTasksOnly hides activities whose developer is not the given user', () => {
    expect(
      matchesLegendFilter(activity({ developer: 'Fulano' }), {
        bugOnly: false,
        atrasoOnly: false,
        myTasksOnly: true,
        currentUserDisplayName: 'Ciclana',
      }),
    ).toBe(false);
  });

  test('myTasksOnly keeps activities whose developer matches the given user', () => {
    expect(
      matchesLegendFilter(activity({ developer: 'Fulano' }), {
        bugOnly: false,
        atrasoOnly: false,
        myTasksOnly: true,
        currentUserDisplayName: 'Fulano',
      }),
    ).toBe(true);
  });

  test('myTasksOnly matches case/whitespace-insensitively', () => {
    expect(
      matchesLegendFilter(activity({ developer: '  Fulano  ' }), {
        bugOnly: false,
        atrasoOnly: false,
        myTasksOnly: true,
        currentUserDisplayName: 'fulano',
      }),
    ).toBe(true);
  });

  test('myTasksOnly hides everything when there is no current user to compare against', () => {
    expect(
      matchesLegendFilter(activity({ developer: 'Fulano' }), {
        bugOnly: false,
        atrasoOnly: false,
        myTasksOnly: true,
        currentUserDisplayName: null,
      }),
    ).toBe(false);
  });

  test('myTasksOnly combines with the other filters as AND', () => {
    const mineNotOverdue = activity({ developer: 'Fulano', isOverdue: false });
    const overdueNotMine = activity({ developer: 'Ciclana', isOverdue: true });
    const both = activity({ developer: 'Fulano', isOverdue: true });
    const filters = { bugOnly: false, atrasoOnly: true, myTasksOnly: true, currentUserDisplayName: 'Fulano' };
    expect(matchesLegendFilter(mineNotOverdue, filters)).toBe(false);
    expect(matchesLegendFilter(overdueNotMine, filters)).toBe(false);
    expect(matchesLegendFilter(both, filters)).toBe(true);
  });
});

describe('computeOverrunDash', () => {
  test('returns null when the feature is disabled, even if the phase overran', () => {
    expect(computeOverrunDash(100, 140, false)).toBeNull();
  });

  test('returns null when enabled but the phase has not overrun (fillRight within the box)', () => {
    expect(computeOverrunDash(100, 100.5, true)).toBeNull();
  });

  test('returns the overrun rectangle from boxRight to fillRight when enabled and overrun', () => {
    expect(computeOverrunDash(100, 140, true)).toEqual({ left: 100, width: 40 });
  });

  test('clamps to a minimum width so a barely-late overrun stays visible', () => {
    expect(computeOverrunDash(100, 102, true)).toEqual({ left: 100, width: 4 });
  });
});

describe('computeSprintCompletion', () => {
  test('returns all zeroes for an empty activity list', () => {
    expect(computeSprintCompletion([])).toEqual({ doneCount: 0, totalCount: 0, percent: 0 });
  });

  test('counts isDone activities as done', () => {
    const result = computeSprintCompletion([activity({ isDone: true }), activity({ isDone: false })]);
    expect(result).toEqual({ doneCount: 1, totalCount: 2, percent: 50 });
  });

  test('counts testDone (Aguardando liberação) activities as done too, even without isDone', () => {
    const result = computeSprintCompletion([activity({ isDone: false, testDone: true }), activity({ isDone: false, testDone: false })]);
    expect(result).toEqual({ doneCount: 1, totalCount: 2, percent: 50 });
  });

  test('does not double count an activity that is both isDone and testDone', () => {
    const result = computeSprintCompletion([activity({ isDone: true, testDone: true })]);
    expect(result).toEqual({ doneCount: 1, totalCount: 1, percent: 100 });
  });

  test('rounds the percentage', () => {
    const result = computeSprintCompletion([activity({ isDone: true }), activity({ isDone: false }), activity({ isDone: false })]);
    expect(result.percent).toBe(33);
  });

  test('bugs on an activity never count toward the totals, only the activity itself does', () => {
    const busyWithBugs = activity({ isDone: false, testDone: false, bugs: [bug(), bug(), bug()] });
    expect(computeSprintCompletion([busyWithBugs])).toEqual({ doneCount: 0, totalCount: 1, percent: 0 });
  });
});

describe('formatStatusBreakdownTooltip', () => {
  test('returns an empty string for an empty activity list', () => {
    expect(formatStatusBreakdownTooltip([])).toBe('');
  });

  test('formats a single status at 100%', () => {
    const activities = [activity({ status: 'Em andamento' }), activity({ status: 'Em andamento' })];
    expect(formatStatusBreakdownTooltip(activities)).toBe('Em andamento: 100% (2)');
  });

  test('formats multiple statuses, one per line, with rounded percentages', () => {
    const activities = [
      activity({ status: 'Em andamento' }),
      activity({ status: 'Em andamento' }),
      activity({ isDone: true, status: 'Atendida' }),
    ];
    const lines = formatStatusBreakdownTooltip(activities).split('\n');
    expect(lines).toContain('Em andamento: 67% (2)');
    expect(lines).toContain('Atendida: 33% (1)');
    expect(lines).toHaveLength(2);
  });
});

describe('groupBugsByArtifact', () => {
  test('returns an empty array for no bugs', () => {
    expect(groupBugsByArtifact([])).toEqual([]);
  });

  test('groups bugs by artifact, ordered Requisito then Implementação', () => {
    const bugRequisito = bug({ key: 'B1', artifact: 'requisito' });
    const bugImpl = bug({ key: 'B2', artifact: 'implementacao' });
    const groups = groupBugsByArtifact([bugImpl, bugRequisito]);

    expect(groups.map((g) => g.key)).toEqual(['requisito', 'implementacao']);
    expect(groups[0].label).toBe('Requisito');
    expect(groups[0].bugs).toEqual([bugRequisito]);
    expect(groups[1].label).toBe('Implementação');
    expect(groups[1].bugs).toEqual([bugImpl]);
  });

  test('omits a group entirely when it has no bugs', () => {
    const groups = groupBugsByArtifact([bug({ artifact: 'requisito' })]);
    expect(groups.map((g) => g.key)).toEqual(['requisito']);
  });

  test('puts bugs with no recognized artifact in a trailing "Sem artefato" group', () => {
    const groups = groupBugsByArtifact([bug({ artifact: null })]);
    expect(groups.map((g) => g.key)).toEqual([null]);
    expect(groups[0].label).toBe('Sem artefato');
  });

  test('keeps the same resolved-first ordering as today within each group', () => {
    const unresolved = bug({ key: 'B1', artifact: 'requisito', status: 'Em correção' });
    const resolved = bug({ key: 'B2', artifact: 'requisito', status: 'Atendida' });
    const groups = groupBugsByArtifact([unresolved, resolved]);
    expect(groups[0].bugs.map((b) => b.key)).toEqual(['B2', 'B1']);
  });
});

describe('groupBugsByStatus', () => {
  test('returns an empty array for no bugs', () => {
    expect(groupBugsByStatus([])).toEqual([]);
  });

  test('puts a bug with an active status (e.g. "Em correção") under "Em andamento", expanded by default', () => {
    const groups = groupBugsByStatus([bug({ key: 'B1', status: 'Em correção' })]);
    expect(groups).toEqual([{ key: 'em-andamento', label: 'Em andamento', collapsedByDefault: false, bugs: [expect.objectContaining({ key: 'B1' })] }]);
  });

  test('puts a bug with status "Não atendida" in its own group, collapsed by default', () => {
    const groups = groupBugsByStatus([bug({ key: 'B1', status: 'Não atendida' })]);
    expect(groups).toEqual([{ key: 'nao-atendida', label: 'Não atendida', collapsedByDefault: true, bugs: [expect.objectContaining({ key: 'B1' })] }]);
  });

  test('puts a bug with status "Atendida" under "Atendidos", collapsed by default', () => {
    const groups = groupBugsByStatus([bug({ key: 'B1', status: 'Atendida' })]);
    expect(groups).toEqual([{ key: 'atendida', label: 'Atendidos', collapsedByDefault: true, bugs: [expect.objectContaining({ key: 'B1' })] }]);
  });

  test('treats other active statuses (e.g. "Em testes", "Disponível para testes") as "Em andamento" too', () => {
    const groups = groupBugsByStatus([bug({ key: 'B1', status: 'Em testes' }), bug({ key: 'B2', status: 'Disponível para testes' })]);
    expect(groups.map((g) => g.key)).toEqual(['em-andamento']);
    expect(groups[0].bugs.map((b) => b.key)).toEqual(['B1', 'B2']);
  });

  test('omits a group entirely when it has no bugs', () => {
    const groups = groupBugsByStatus([bug({ status: 'Atendida' })]);
    expect(groups.map((g) => g.key)).toEqual(['atendida']);
  });

  test('orders groups as Em andamento, Não atendida, Atendidos regardless of input order', () => {
    const groups = groupBugsByStatus([
      bug({ key: 'B1', status: 'Atendida' }),
      bug({ key: 'B2', status: 'Não atendida' }),
      bug({ key: 'B3', status: 'Em correção' }),
    ]);
    expect(groups.map((g) => g.key)).toEqual(['em-andamento', 'nao-atendida', 'atendida']);
  });

  test('is case/accent-insensitive when matching status text', () => {
    const groups = groupBugsByStatus([bug({ status: 'ATENDIDA' })]);
    expect(groups.map((g) => g.key)).toEqual(['atendida']);
  });
});

describe('formatFullDate', () => {
  test('formats an ISO date as DD/MM/YYYY', () => {
    expect(formatFullDate('2026-10-05')).toBe('05/10/2026');
  });
});

describe('isSameMonth', () => {
  test('returns true for two dates in the same year and month', () => {
    expect(isSameMonth('2026-10-01', '2026-10-31')).toBe(true);
  });

  test('returns false for dates in different months', () => {
    expect(isSameMonth('2026-10-31', '2026-11-01')).toBe(false);
  });

  test('returns false for the same month in different years', () => {
    expect(isSameMonth('2025-10-05', '2026-10-05')).toBe(false);
  });
});

describe('resolveDeadlineRulers', () => {
  const s1 = sprintInfo({ id: 'S1', name: 'Sprint 1', endDate: '2026-09-20' });
  const s2 = sprintInfo({ id: 'S2', name: 'Sprint 2', endDate: '2026-10-05' });
  const settingsS1 = {
    S1: {
      hoursPerPf: 5,
      hoursPerDay: null,
      lastPublishDay: '2026-09-10',
      lastTestDay: '2026-09-12',
      publishDay: '2026-09-15',
      group: null,
      includedInGroupFilter: true,
    },
  };

  test('returns nothing when the switch is off, regardless of configured dates', () => {
    expect(resolveDeadlineRulers(false, settingsS1, [], [s1])).toEqual([]);
  });

  test('returns the 3 configured deadlines for the only sprint, when no sprint filter is applied (all sprints in scope)', () => {
    const rulers = resolveDeadlineRulers(true, settingsS1, [], [s1]);
    expect(rulers.map((r) => r.key)).toEqual(['lastPublishDay-S1', 'lastTestDay-S1', 'publishDay-S1']);
    expect(rulers.map((r) => r.date)).toEqual(['2026-09-10', '2026-09-12', '2026-09-15']);
  });

  test('omits a deadline ruler whose date is not configured', () => {
    const settings = { S1: { ...settingsS1.S1, lastTestDay: null } };
    const rulers = resolveDeadlineRulers(true, settings, [], [s1]);
    expect(rulers.map((r) => r.key)).toEqual(['lastPublishDay-S1', 'publishDay-S1']);
  });

  test('omits every ruler for a sprint with no saved settings at all', () => {
    expect(resolveDeadlineRulers(true, {}, [], [s1])).toEqual([]);
  });

  test('does not include the sprint name in the label when only one sprint is in scope', () => {
    const rulers = resolveDeadlineRulers(true, settingsS1, ['S1'], [s1]);
    expect(rulers.find((r) => r.key === 'lastPublishDay-S1')?.label).toBe('Último dia implementação');
  });

  test('includes each sprint name in the label when combining multiple sprints with their own settings', () => {
    const settings = {
      S1: settingsS1.S1,
      S2: { hoursPerPf: 6, hoursPerDay: null, lastPublishDay: '2026-09-28', lastTestDay: null, publishDay: null, group: null, includedInGroupFilter: true },
    };
    const rulers = resolveDeadlineRulers(true, settings, [], [s1, s2]);
    expect(rulers.map((r) => r.key)).toEqual(['lastPublishDay-S1', 'lastTestDay-S1', 'publishDay-S1', 'lastPublishDay-S2']);
    expect(rulers.find((r) => r.key === 'lastPublishDay-S1')?.label).toBe('Último dia implementação (Sprint 1)');
    expect(rulers.find((r) => r.key === 'lastPublishDay-S2')?.label).toBe('Último dia implementação (Sprint 2)');
  });

  test('only considers sprints inside the current sprintFilter, ignoring other sprints\' settings', () => {
    const settings = {
      S1: settingsS1.S1,
      S2: { hoursPerPf: 6, hoursPerDay: null, lastPublishDay: '2026-09-28', lastTestDay: null, publishDay: null, group: null, includedInGroupFilter: true },
    };
    const rulers = resolveDeadlineRulers(true, settings, ['S1'], [s1, s2]);
    expect(rulers.filter((r) => r.key !== 'sprintEnd').every((r) => r.key.endsWith('-S1'))).toBe(true);
  });

  test('adds a ruler for the sprint end date when exactly one sprint is selected', () => {
    const rulers = resolveDeadlineRulers(true, settingsS1, ['S1'], [s1]);
    expect(rulers.map((r) => r.key)).toEqual(['lastPublishDay-S1', 'lastTestDay-S1', 'publishDay-S1', 'sprintEnd']);
    expect(rulers[3].date).toBe('2026-09-20');
  });

  test('does not add the sprint end ruler when no sprint or more than one sprint is selected', () => {
    expect(resolveDeadlineRulers(true, settingsS1, [], [s1, s2]).some((r) => r.key === 'sprintEnd')).toBe(false);
    expect(resolveDeadlineRulers(true, settingsS1, ['S1', 'S2'], [s1, s2]).some((r) => r.key === 'sprintEnd')).toBe(false);
  });

  test('gives each ruler a distinct color and only the sprint end ruler pulses', () => {
    const rulers = resolveDeadlineRulers(true, settingsS1, ['S1'], [s1]);
    const byKey = Object.fromEntries(rulers.map((r) => [r.key, r]));
    expect(byKey['lastPublishDay-S1']).toMatchObject({ color: 'var(--text-muted)', pulse: false });
    expect(byKey['lastTestDay-S1']).toMatchObject({ color: 'var(--series-test)', pulse: false });
    expect(byKey['publishDay-S1']).toMatchObject({ color: 'var(--status-critical)', pulse: false });
    expect(byKey.sprintEnd).toMatchObject({ color: 'var(--status-good)', pulse: true });
  });

  test('the configured deadlines render as badges; only the sprint end ruler renders as a bar', () => {
    const rulers = resolveDeadlineRulers(true, settingsS1, ['S1'], [s1]);
    const byKey = Object.fromEntries(rulers.map((r) => [r.key, r]));
    expect(byKey['lastPublishDay-S1']).toMatchObject({ display: 'badge', badgeText: 'ddl imp' });
    expect(byKey['lastTestDay-S1']).toMatchObject({ display: 'badge', badgeText: 'ddl qa' });
    expect(byKey['publishDay-S1']).toMatchObject({ display: 'badge', badgeText: 'deploy' });
    expect(byKey.sprintEnd).toMatchObject({ display: 'bar' });
  });
});

describe('groupDeadlineBadges', () => {
  function ruler(overrides: Partial<DeadlineRuler>): DeadlineRuler {
    return {
      key: 'lastPublishDay',
      label: 'Último dia implementação',
      date: '2026-09-10',
      color: 'var(--text-muted)',
      pulse: false,
      display: 'badge',
      badgeText: 'ddl imp',
      ...overrides,
    };
  }

  test('groups badge rulers by their exact date when it is a visible business day', () => {
    const dayIndexByDate = new Map([
      ['2026-09-10', 0],
      ['2026-09-11', 1],
    ]);
    const groups = groupDeadlineBadges([ruler({ date: '2026-09-10' })], dayIndexByDate);
    expect(groups).toEqual([{ date: '2026-09-10', badges: [ruler({ date: '2026-09-10' })] }]);
  });

  test('snaps a weekend date forward to the next visible business day, same as the ruler bars do', () => {
    // 2026-09-12 is a Saturday; next business day in the map is Monday 2026-09-14.
    const dayIndexByDate = new Map([
      ['2026-09-11', 0],
      ['2026-09-14', 1],
    ]);
    const groups = groupDeadlineBadges([ruler({ key: 'lastTestDay', badgeText: 'ddl qa', date: '2026-09-12' })], dayIndexByDate);
    expect(groups).toEqual([{ date: '2026-09-14', badges: [ruler({ key: 'lastTestDay', badgeText: 'ddl qa', date: '2026-09-12' })] }]);
  });

  test('stacks multiple badges that land on the same visible day, preserving ruler order', () => {
    const dayIndexByDate = new Map([['2026-09-10', 0]]);
    const a = ruler({ key: 'lastPublishDay', badgeText: 'ddl imp', date: '2026-09-10' });
    const b = ruler({ key: 'publishDay', badgeText: 'deploy', date: '2026-09-10', color: 'var(--status-critical)' });
    expect(groupDeadlineBadges([a, b], dayIndexByDate)).toEqual([{ date: '2026-09-10', badges: [a, b] }]);
  });

  test('ignores bar-display rulers (e.g. sprint end) entirely', () => {
    const dayIndexByDate = new Map([['2026-09-10', 0]]);
    const bar = ruler({ key: 'sprintEnd', display: 'bar', badgeText: '', date: '2026-09-10' });
    expect(groupDeadlineBadges([bar], dayIndexByDate)).toEqual([]);
  });
});

