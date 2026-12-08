import { describe, expect, test } from 'vitest';
import { mapActivity, type RawStory } from './mapActivity.js';
import type { ParsedSprint } from '../jira/parseSprintField.js';
import type { BugSubtask } from './types.js';

const sprint: ParsedSprint = {
  id: '7590',
  name: 'ALM S09 2026 Edital',
  state: 'ACTIVE',
  startDate: '2026-09-03',
  endDate: '2026-10-05',
  startDateTime: '2026-09-03T00:00:00.000-03:00',
  endDateTime: '2026-10-05T23:59:00.000-03:00',
};

function baseStory(overrides: Partial<RawStory> = {}): RawStory {
  return {
    key: 'EC-11751',
    summary: 'Permitir definir cota de consumo',
    status: 'Em andamento',
    statusCategory: 'Em andamento',
    storyPoints: 3,
    assignee: null,
    testador: 'Luana de Souza Bez Batti',
    reporter: 'Carlos Solicitante',
    created: '2026-07-08T10:26:04.000-0300',
    updated: '2026-09-08T16:37:55.000-0300',
    ...overrides,
  };
}

function bug(overrides: Partial<BugSubtask> = {}): BugSubtask {
  return {
    key: 'EC-11983',
    title: 'Bug de exemplo',
    developer: 'Guilherme Henrique Gibim de Mello',
    status: 'Atendida',
    startDate: '2026-08-27',
    endDate: '2026-09-08',
    worklogEntries: [],
    artifact: null,
    labels: [],
    url: 'https://desenv.betha.com.br/browse/EC-11983',
    requester: null,
    ...overrides,
  };
}

describe('mapActivity', () => {
  test('builds the Jira browse URL from the base URL and key', () => {
    const activity = mapActivity({
      story: baseStory(),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.url).toBe('https://desenv.betha.com.br/browse/EC-11751');
  });

  test('uses the Implementação subtask date as startDate when available', () => {
    const activity = mapActivity({
      story: baseStory(),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.startDate).toBe('2026-08-04');
  });

  test('falls back to the story created date when there is no Implementação subtask yet', () => {
    const activity = mapActivity({
      story: baseStory({ created: '2026-07-08T10:26:04.000-0300' }),
      sprint,
      implStartDate: null,
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.startDate).toBe('2026-07-08');
  });

  test('marks as carried when start date precedes the sprint start date', () => {
    const activity = mapActivity({
      story: baseStory(),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.isCarried).toBe(true);
  });

  test('flags addedAfterSprintStart when sprintEnteredAt is after the sprint startDateTime', () => {
    const activity = mapActivity({
      story: baseStory(),
      sprint, // sprint.startDateTime is 2026-09-03T00:00:00.000-03:00
      implStartDate: '2026-09-04',
      sprintEnteredAt: '2026-09-05T14:00:00.000-0300',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.addedAfterSprintStart).toBe(true);
    expect(activity.sprintEnteredAt).toBe('2026-09-05T14:00:00.000-0300');
  });

  test('does not flag addedAfterSprintStart when sprintEnteredAt is before the sprint startDateTime', () => {
    const activity = mapActivity({
      story: baseStory(),
      sprint,
      implStartDate: '2026-08-20',
      sprintEnteredAt: '2026-09-01T14:00:00.000-0300',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.addedAfterSprintStart).toBe(false);
  });

  test('does not flag addedAfterSprintStart when there is no sprintEnteredAt', () => {
    const activity = mapActivity({
      story: baseStory(),
      sprint,
      implStartDate: '2026-09-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.addedAfterSprintStart).toBe(false);
    expect(activity.sprintEnteredAt).toBeNull();
  });

  test('does not flag addedAfterSprintStart for a carried-over activity, even with a late sprintEnteredAt', () => {
    const activity = mapActivity({
      story: baseStory(),
      sprint,
      implStartDate: '2026-08-04', // before sprint.startDate -> isCarried
      sprintEnteredAt: '2026-09-05T14:00:00.000-0300',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.isCarried).toBe(true);
    expect(activity.addedAfterSprintStart).toBe(false);
  });

  test('computes dueDate from the timeline when storyPoints is set', () => {
    const activity = mapActivity({
      story: baseStory({ storyPoints: 10 }),
      sprint,
      implStartDate: '2026-09-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.dueDate).toBe('2026-09-16');
  });

  test('leaves dueDate null when there is no storyPoints estimate', () => {
    const activity = mapActivity({
      story: baseStory({ storyPoints: null }),
      sprint,
      implStartDate: '2026-09-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.dueDate).toBeNull();
    expect(activity.implWindow).toBeNull();
    expect(activity.testWindow).toBeNull();
  });

  test('flags notStarted when there is no Implementação subtask yet and the story is not done', () => {
    const activity = mapActivity({
      story: baseStory({ storyPoints: 1.75, statusCategory: 'Novo', status: 'Novo', created: '2026-08-12T10:00:00.000-0300' }),
      sprint,
      implStartDate: null,
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.notStarted).toBe(true);
  });

  test('does not flag notStarted once an Implementação subtask exists', () => {
    const activity = mapActivity({
      story: baseStory({ storyPoints: 1.75, statusCategory: 'Em andamento' }),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.notStarted).toBe(false);
  });

  test('does not flag a done activity as notStarted, even without an Implementação subtask', () => {
    const activity = mapActivity({
      story: baseStory({ storyPoints: 1.75, statusCategory: 'Concluído', status: 'Atendida' }),
      sprint,
      implStartDate: null,
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.notStarted).toBe(false);
  });

  test('does not project dueDate/implWindow/testWindow for a notStarted activity, even with a storyPoints estimate', () => {
    const activity = mapActivity({
      story: baseStory({ storyPoints: 1.75, statusCategory: 'Novo', created: '2026-08-12T10:00:00.000-0300' }),
      sprint,
      implStartDate: null,
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.dueDate).toBeNull();
    expect(activity.implWindow).toBeNull();
    expect(activity.testWindow).toBeNull();
  });

  test('exposes implDone as a field on the returned activity', () => {
    const activity = mapActivity({
      story: baseStory({ statusCategory: 'Em andamento' }),
      sprint,
      implStartDate: '2026-08-04',
      implDone: true,
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.implDone).toBe(true);
  });

  test('defaults implDone to false when not provided', () => {
    const activity = mapActivity({
      story: baseStory({ statusCategory: 'Em andamento' }),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.implDone).toBe(false);
  });

  test('does not flag a notStarted activity as carried, even when its creation date predates the sprint', () => {
    const activity = mapActivity({
      story: baseStory({ storyPoints: 1.75, statusCategory: 'Novo', created: '2026-08-12T10:00:00.000-0300' }),
      sprint, // sprint.startDate is 2026-09-03, after the creation date
      implStartDate: null,
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.isCarried).toBe(false);
  });

  test('does not flag a notStarted activity as overdue', () => {
    const activity = mapActivity({
      story: baseStory({ storyPoints: 1.75, statusCategory: 'Novo', created: '2026-01-01T10:00:00.000-0300' }),
      sprint,
      implStartDate: null,
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.isOverdue).toBe(false);
  });

  test('overrides status to "Ag. início dos testes" when the Implementação subtask is done but the Teste subtask has no worklog yet', () => {
    const activity = mapActivity({
      story: baseStory({ status: 'Em andamento', statusCategory: 'Em andamento' }),
      sprint,
      implStartDate: '2026-08-04',
      implDone: true,
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.status).toBe('Ag. início dos testes');
  });

  test('overrides status to "Em testes" once the Teste subtask has a worklog entry', () => {
    const activity = mapActivity({
      story: baseStory({ status: 'Em andamento', statusCategory: 'Em andamento' }),
      sprint,
      implStartDate: '2026-08-04',
      implDone: true,
      worklogEntries: [{ subtaskType: 'Teste', author: 'Luana de Souza Bez Batti', date: '2026-09-08', hours: 1, comment: null }],
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.status).toBe('Em testes');
  });

  test('ignores Implementação worklog entries when deciding between "Ag. início dos testes" and "Em testes"', () => {
    const activity = mapActivity({
      story: baseStory({ status: 'Em andamento', statusCategory: 'Em andamento' }),
      sprint,
      implStartDate: '2026-08-04',
      implDone: true,
      worklogEntries: [{ subtaskType: 'Implementação', author: 'Fulano', date: '2026-09-05', hours: 4, comment: null }],
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.status).toBe('Ag. início dos testes');
  });

  test('keeps the original story status when the Implementação subtask is not done', () => {
    const activity = mapActivity({
      story: baseStory({ status: 'Em andamento', statusCategory: 'Em andamento' }),
      sprint,
      implStartDate: '2026-08-04',
      implDone: false,
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.status).toBe('Em andamento');
  });

  test('keeps the original story status once the story itself is done, even if implDone is true', () => {
    const activity = mapActivity({
      story: baseStory({ status: 'Atendida', statusCategory: 'Concluído' }),
      sprint,
      implStartDate: '2026-08-04',
      implDone: true,
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.status).toBe('Atendida');
  });

  test('defaults implDone to false when not provided', () => {
    const activity = mapActivity({
      story: baseStory({ status: 'Em andamento', statusCategory: 'Em andamento' }),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.status).toBe('Em andamento');
  });

  test('overrides status to "Aguardando liberação" when the Teste subtask is done but the story is not', () => {
    const activity = mapActivity({
      story: baseStory({ status: 'Em andamento', statusCategory: 'Em andamento' }),
      sprint,
      implStartDate: '2026-08-04',
      implDone: true,
      testDone: true,
      testDoneDate: '2026-09-08',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.status).toBe('Aguardando liberação');
  });

  test('overrides status to "Em code review" when the Implementação subtask is "Aguardando liberação para testes"', () => {
    const activity = mapActivity({
      story: baseStory({ status: 'Em andamento', statusCategory: 'Em andamento' }),
      sprint,
      implStartDate: '2026-08-04',
      implAwaitingCodeReview: true,
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.status).toBe('Em code review');
  });

  test('defaults implAwaitingCodeReview to false when not provided', () => {
    const activity = mapActivity({
      story: baseStory({ status: 'Em andamento', statusCategory: 'Em andamento' }),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.status).toBe('Em andamento');
  });

  test('"Aguardando liberação" takes priority over "Em code review" when testDone is also true', () => {
    const activity = mapActivity({
      story: baseStory({ statusCategory: 'Em andamento' }),
      sprint,
      implStartDate: '2026-08-04',
      implAwaitingCodeReview: true,
      testDone: true,
      testDoneDate: '2026-09-08',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.status).toBe('Aguardando liberação');
  });

  test('"Em testes"/"Ag. início dos testes" take priority over "Em code review" when implDone is also true', () => {
    const activity = mapActivity({
      story: baseStory({ statusCategory: 'Em andamento' }),
      sprint,
      implStartDate: '2026-08-04',
      implDone: true,
      implAwaitingCodeReview: true,
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.status).toBe('Ag. início dos testes');
  });

  test('"Aguardando liberação" takes priority over "Em testes" when both implDone and testDone are true', () => {
    const activity = mapActivity({
      story: baseStory({ statusCategory: 'Em andamento' }),
      sprint,
      implStartDate: '2026-08-04',
      implDone: true,
      testDone: true,
      testDoneDate: '2026-09-08',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.status).toBe('Aguardando liberação');
  });

  test('keeps the original story status once the story itself is done, even if testDone is true', () => {
    const activity = mapActivity({
      story: baseStory({ status: 'Atendida', statusCategory: 'Concluído' }),
      sprint,
      implStartDate: '2026-08-04',
      testDone: true,
      testDoneDate: '2026-09-08',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.status).toBe('Atendida');
  });

  test('exposes implDoneDate when implDone is true', () => {
    const activity = mapActivity({
      story: baseStory({ statusCategory: 'Em andamento' }),
      sprint,
      implStartDate: '2026-08-04',
      implDone: true,
      implDoneDate: '2026-09-18',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.implDoneDate).toBe('2026-09-18');
  });

  test('leaves implDoneDate null when implDone is false, even if a date was provided', () => {
    const activity = mapActivity({
      story: baseStory({ statusCategory: 'Em andamento' }),
      sprint,
      implStartDate: '2026-08-04',
      implDone: false,
      implDoneDate: '2026-09-18',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.implDoneDate).toBeNull();
  });

  test('defaults implDoneDate to null when not provided', () => {
    const activity = mapActivity({
      story: baseStory({ statusCategory: 'Em andamento' }),
      sprint,
      implStartDate: '2026-08-04',
      implDone: true,
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.implDoneDate).toBeNull();
  });

  test('uses the Teste subtask completion date as deliveredDate when testDone but the story is not formally done', () => {
    const activity = mapActivity({
      story: baseStory({ statusCategory: 'Em andamento', updated: '2026-01-01T00:00:00.000-0300' }),
      sprint,
      implStartDate: '2026-08-04',
      testDone: true,
      testDoneDate: '2026-09-08',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.deliveredDate).toBe('2026-09-08');
  });

  test('leaves deliveredDate null when testDone is true but testDoneDate is missing', () => {
    const activity = mapActivity({
      story: baseStory({ statusCategory: 'Em andamento' }),
      sprint,
      implStartDate: '2026-08-04',
      testDone: true,
      testDoneDate: null,
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.deliveredDate).toBeNull();
  });

  test('is not overdue once testDone is true, even with an expired dueDate, and exposes testDone', () => {
    const activity = mapActivity({
      story: baseStory({ storyPoints: 10, statusCategory: 'Em andamento' }),
      sprint,
      implStartDate: '2026-08-04', // dueDate falls well before "today", would normally be overdue
      testDone: true,
      testDoneDate: '2026-09-08',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.isOverdue).toBe(false);
    expect(activity.testDone).toBe(true);
  });

  test('defaults testDone to false and testDoneDate to not affecting deliveredDate when not provided', () => {
    const activity = mapActivity({
      story: baseStory({ statusCategory: 'Em andamento' }),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.testDone).toBe(false);
    expect(activity.deliveredDate).toBeNull();
  });

  test('flags notImpactsDeploy when the story carries the "não-impacta-deploy" label', () => {
    const activity = mapActivity({
      story: baseStory({ labels: ['não-impacta-deploy'] }),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.notImpactsDeploy).toBe(true);
  });

  test('does not flag notImpactsDeploy for unrelated labels', () => {
    const activity = mapActivity({
      story: baseStory({ labels: ['outra-label'] }),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.notImpactsDeploy).toBe(false);
  });

  test('defaults notImpactsDeploy to false when the story has no labels at all', () => {
    const activity = mapActivity({
      story: baseStory({ labels: undefined }),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.notImpactsDeploy).toBe(false);
  });

  test('flags earlyDelivery when the story carries the "liberacao_antecipada" label', () => {
    const activity = mapActivity({
      story: baseStory({ labels: ['liberacao_antecipada'] }),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.earlyDelivery).toBe(true);
  });

  test('does not flag earlyDelivery for unrelated labels', () => {
    const activity = mapActivity({
      story: baseStory({ labels: ['outra-label'] }),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.earlyDelivery).toBe(false);
  });

  test('defaults earlyDelivery to false when the story has no labels at all', () => {
    const activity = mapActivity({
      story: baseStory({ labels: undefined }),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.earlyDelivery).toBe(false);
  });

  test('flags featureFlag when the story carries the "feature-flag" label', () => {
    const activity = mapActivity({
      story: baseStory({ labels: ['feature-flag'] }),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.featureFlag).toBe(true);
  });

  test('does not flag featureFlag for unrelated labels', () => {
    const activity = mapActivity({
      story: baseStory({ labels: ['outra-label'] }),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.featureFlag).toBe(false);
  });

  test('defaults featureFlag to false when the story has no labels at all', () => {
    const activity = mapActivity({
      story: baseStory({ labels: undefined }),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.featureFlag).toBe(false);
  });

  test('carries legalRequirement and legalDeadline through when provided', () => {
    const activity = mapActivity({
      story: baseStory(),
      sprint,
      implStartDate: '2026-08-04',
      legalRequirement: 'Lei 14.133/2021',
      legalDeadline: '2026-12-31',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.legalRequirement).toBe('Lei 14.133/2021');
    expect(activity.legalDeadline).toBe('2026-12-31');
  });

  test('defaults legalRequirement and legalDeadline to null when not provided', () => {
    const activity = mapActivity({
      story: baseStory(),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.legalRequirement).toBeNull();
    expect(activity.legalDeadline).toBeNull();
  });

  test('allows legalDeadline to be null even when legalRequirement is set (exigência sem prazo definido)', () => {
    const activity = mapActivity({
      story: baseStory(),
      sprint,
      implStartDate: '2026-08-04',
      legalRequirement: 'e-SFINGE',
      legalDeadline: null,
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.legalRequirement).toBe('e-SFINGE');
    expect(activity.legalDeadline).toBeNull();
  });

  test('computes implEstimatedHours/testEstimatedHours as the exact 70/30 split of the PF-based estimate', () => {
    const activity = mapActivity({
      story: baseStory({ storyPoints: 10 }),
      sprint,
      implStartDate: '2026-09-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
      hoursPerPf: 5,
      hoursPerDay: 8,
    });
    // estimativa total: 10 PF x 5h/PF = 50h -> split exato: 35h Impl, 15h Teste (não deriva da
    // janela em dias arredondados).
    expect(activity.implEstimatedHours).toBeCloseTo(35);
    expect(activity.testEstimatedHours).toBeCloseTo(15);
  });

  test('leaves implEstimatedHours/testEstimatedHours null when there is no timeline (no estimate)', () => {
    const activity = mapActivity({
      story: baseStory({ storyPoints: null }),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.implEstimatedHours).toBeNull();
    expect(activity.testEstimatedHours).toBeNull();
  });

  test('leaves implEstimatedHours/testEstimatedHours null for a notStarted activity, even with an estimate', () => {
    const activity = mapActivity({
      story: baseStory({ storyPoints: 10, statusCategory: 'Novo' }),
      sprint,
      implStartDate: null,
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.implEstimatedHours).toBeNull();
    expect(activity.testEstimatedHours).toBeNull();
  });

  test('passes implLoggedHours, testLoggedHours and worklogEntries through untouched', () => {
    const worklogEntries = [
      { subtaskType: 'Implementação' as const, author: 'Fulano', date: '2026-09-08', hours: 4.25, comment: null },
    ];
    const activity = mapActivity({
      story: baseStory(),
      sprint,
      implStartDate: '2026-08-04',
      implLoggedHours: 4.25,
      testLoggedHours: 0,
      worklogEntries,
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.implLoggedHours).toBe(4.25);
    expect(activity.testLoggedHours).toBe(0);
    expect(activity.worklogEntries).toEqual(worklogEntries);
  });

  test('defaults implLoggedHours, testLoggedHours to null and worklogEntries to an empty array', () => {
    const activity = mapActivity({
      story: baseStory(),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.implLoggedHours).toBeNull();
    expect(activity.testLoggedHours).toBeNull();
    expect(activity.worklogEntries).toEqual([]);
  });

  test('flags overdue when dueDate is in the past and status is not done', () => {
    const activity = mapActivity({
      story: baseStory({ storyPoints: 10, statusCategory: 'Em andamento' }),
      sprint,
      implStartDate: '2026-08-04', // dueDate falls well before "today"
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.isOverdue).toBe(true);
  });

  test('never flags a done activity as overdue, even past its dueDate', () => {
    const activity = mapActivity({
      story: baseStory({ storyPoints: 10, statusCategory: 'Concluído', status: 'Atendida' }),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.isOverdue).toBe(false);
    expect(activity.isDone).toBe(true);
    expect(activity.deliveredDate).toBe('2026-09-08');
  });

  test('flags a done activity delivered after its dueDate as not on time', () => {
    const activity = mapActivity({
      story: baseStory({ storyPoints: 10, statusCategory: 'Concluído', status: 'Atendida', updated: '2026-09-08T16:37:55.000-0300' }),
      sprint,
      implStartDate: '2026-08-04', // dueDate: 2026-08-14, well before the 08/09 delivery
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.deliveredOnTime).toBe(false);
  });

  test('prefers doneTransitionDate over story.updated as deliveredDate when both are provided', () => {
    const activity = mapActivity({
      story: baseStory({ storyPoints: 10, statusCategory: 'Concluído', status: 'Atendida', updated: '2026-09-08T16:37:55.000-0300' }),
      sprint,
      implStartDate: '2026-08-04',
      doneTransitionDate: '2026-08-14T11:00:00.000-0300',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.deliveredDate).toBe('2026-08-14');
  });

  test('falls back to story.updated as deliveredDate when doneTransitionDate is not provided (no changelog match)', () => {
    const activity = mapActivity({
      story: baseStory({ storyPoints: 10, statusCategory: 'Concluído', status: 'Atendida', updated: '2026-09-08T16:37:55.000-0300' }),
      sprint,
      implStartDate: '2026-08-04',
      doneTransitionDate: null,
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.deliveredDate).toBe('2026-09-08');
  });

  test('flags a done activity delivered on or before its dueDate as on time', () => {
    const activity = mapActivity({
      story: baseStory({ storyPoints: 10, statusCategory: 'Concluído', status: 'Atendida', updated: '2026-08-10T16:37:55.000-0300' }),
      sprint,
      implStartDate: '2026-08-04', // dueDate: 2026-08-14
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.deliveredOnTime).toBe(true);
  });

  test('leaves deliveredOnTime null when there is no estimate to project a dueDate', () => {
    const activity = mapActivity({
      story: baseStory({ storyPoints: null, statusCategory: 'Concluído', status: 'Atendida' }),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.deliveredOnTime).toBeNull();
  });

  test('leaves deliveredOnTime null for activities not done yet', () => {
    const activity = mapActivity({
      story: baseStory({ storyPoints: 10, statusCategory: 'Em andamento' }),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.deliveredOnTime).toBeNull();
  });

  test('computes assertividadePercent from estimated hours vs. hours logged on Implementação + Teste', () => {
    const activity = mapActivity({
      story: baseStory({ storyPoints: 10, statusCategory: 'Concluído', status: 'Atendida' }),
      sprint,
      implStartDate: '2026-09-04',
      implLoggedHours: 5,
      testLoggedHours: 3,
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
      hoursPerPf: 5,
    });
    // estimado: 10 PF x 5h/PF = 50h; apontado: 5h + 3h = 8h -> 8/50 = 16%
    expect(activity.assertividadePercent).toBeCloseTo(16);
  });

  test('keeps assertividadePercent based on Implementação + Teste only, excluding bug hours', () => {
    const activity = mapActivity({
      story: baseStory({ storyPoints: 10, statusCategory: 'Concluído', status: 'Atendida' }),
      sprint,
      implStartDate: '2026-09-04',
      implLoggedHours: 5,
      testLoggedHours: 3,
      bugs: [bug({ worklogEntries: [{ subtaskType: 'Bug', author: 'Fulano', date: '2026-08-28', hours: 12, comment: null }] })],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
      hoursPerPf: 5,
    });
    // estimado: 50h; apontado (sem bugs): 5h + 3h = 8h -> 8/50 = 16%, igual ao teste sem bugs acima
    expect(activity.assertividadePercent).toBeCloseTo(16);
  });

  test('computes assertividadeComBugsPercent including Implementação + Teste + Bugs', () => {
    const activity = mapActivity({
      story: baseStory({ storyPoints: 10, statusCategory: 'Concluído', status: 'Atendida' }),
      sprint,
      implStartDate: '2026-09-04',
      implLoggedHours: 5,
      testLoggedHours: 3,
      bugs: [bug({ worklogEntries: [{ subtaskType: 'Bug', author: 'Fulano', date: '2026-08-28', hours: 12, comment: null }] })],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
      hoursPerPf: 5,
    });
    // estimado: 50h; apontado (com bugs): 5h + 3h + 12h = 20h -> 20/50 = 40%
    expect(activity.assertividadeComBugsPercent).toBeCloseTo(40);
  });

  test('assertividadeComBugsPercent equals assertividadePercent when the activity has no bugs', () => {
    const activity = mapActivity({
      story: baseStory({ storyPoints: 10, statusCategory: 'Concluído', status: 'Atendida' }),
      sprint,
      implStartDate: '2026-09-04',
      implLoggedHours: 5,
      testLoggedHours: 3,
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
      hoursPerPf: 5,
    });
    expect(activity.assertividadeComBugsPercent).toBeCloseTo(activity.assertividadePercent!);
  });

  test('leaves assertividadeComBugsPercent null for activities not done yet, even with bug hours', () => {
    const activity = mapActivity({
      story: baseStory({ storyPoints: 10, statusCategory: 'Em andamento', status: 'Em andamento' }),
      sprint,
      implStartDate: '2026-09-04',
      implLoggedHours: 5,
      bugs: [bug({ worklogEntries: [{ subtaskType: 'Bug', author: 'Fulano', date: '2026-08-28', hours: 12, comment: null }] })],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
      hoursPerPf: 5,
    });
    expect(activity.assertividadeComBugsPercent).toBeNull();
  });

  test('sums implLoggedHours and testLoggedHours even when only one of them has data', () => {
    const activity = mapActivity({
      story: baseStory({ storyPoints: 10, statusCategory: 'Concluído', status: 'Atendida' }),
      sprint,
      implStartDate: '2026-09-04',
      implLoggedHours: 5,
      testLoggedHours: null,
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
      hoursPerPf: 5,
    });
    // estimado: 50h; apontado: 5h (testLoggedHours null tratado como 0) -> 5/50 = 10%
    expect(activity.assertividadePercent).toBeCloseTo(10);
  });

  test('leaves assertividadePercent null when the activity is done but has no logged hours at all', () => {
    const activity = mapActivity({
      story: baseStory({ storyPoints: 10, statusCategory: 'Concluído', status: 'Atendida' }),
      sprint,
      implStartDate: '2026-09-04',
      implLoggedHours: null,
      testLoggedHours: null,
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.assertividadePercent).toBeNull();
  });

  test('leaves assertividadePercent null for an activity in progress, even with hours already logged', () => {
    const activity = mapActivity({
      story: baseStory({ storyPoints: 10, statusCategory: 'Em andamento' }),
      sprint,
      implStartDate: '2026-09-04',
      implLoggedHours: 5,
      testLoggedHours: 0,
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.assertividadePercent).toBeNull();
  });

  test('leaves assertividadePercent null for activities not done yet', () => {
    const activity = mapActivity({
      story: baseStory({ storyPoints: 10, statusCategory: 'Em andamento' }),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.assertividadePercent).toBeNull();
  });

  // Implementação + Teste "Atendida" já é trabalho funcionalmente concluído — não devia esperar o
  // fechamento formal da story (status "Aguardando liberação") pra entrar na assertividade.
  test('computes assertividadePercent for an activity awaiting release (testDone), even though the story itself is not formally closed', () => {
    const activity = mapActivity({
      story: baseStory({ storyPoints: 10, statusCategory: 'Em andamento', status: 'Em andamento' }),
      sprint,
      implStartDate: '2026-09-04',
      implLoggedHours: 5,
      testLoggedHours: 3,
      testDone: true,
      testDoneDate: '2026-09-08',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
      hoursPerPf: 5,
    });
    expect(activity.isDone).toBe(false);
    expect(activity.assertividadePercent).toBeCloseTo(16);
  });

  test('computes assertividadeComBugsPercent for an activity awaiting release (testDone) too', () => {
    const activity = mapActivity({
      story: baseStory({ storyPoints: 10, statusCategory: 'Em andamento', status: 'Em andamento' }),
      sprint,
      implStartDate: '2026-09-04',
      implLoggedHours: 5,
      testLoggedHours: 3,
      testDone: true,
      testDoneDate: '2026-09-08',
      bugs: [bug({ worklogEntries: [{ subtaskType: 'Bug', author: 'Fulano', date: '2026-08-28', hours: 12, comment: null }] })],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
      hoursPerPf: 5,
    });
    expect(activity.assertividadeComBugsPercent).toBeCloseTo(40);
  });

  test('leaves assertividadePercent null when there is no estimate', () => {
    const activity = mapActivity({
      story: baseStory({ storyPoints: null, statusCategory: 'Concluído', status: 'Atendida' }),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.assertividadePercent).toBeNull();
  });

  test('normalizes "Concluido" without accent as done too', () => {
    const activity = mapActivity({
      story: baseStory({ statusCategory: 'Concluido' }),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.isDone).toBe(true);
  });

  test('passes bugs through untouched', () => {
    const bugs = [
      { key: 'EC-11983', title: 'Bug X', developer: 'Fulano', status: 'Em correção', startDate: '2026-08-27', endDate: '2026-09-03', worklogEntries: [], artifact: null, labels: [], url: 'https://desenv.betha.com.br/browse/EC-11983', requester: null },
    ];
    const activity = mapActivity({
      story: baseStory(),
      sprint,
      implStartDate: '2026-08-04',
      bugs,
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.bugs).toEqual(bugs);
  });

  test('does not fold bug worklog hours into implLoggedHours — they show separately as bugsLoggedHours', () => {
    const bugs = [
      {
        key: 'EC-11983',
        title: 'Bug X',
        developer: 'Fulano',
        status: 'Em correção',
        startDate: '2026-08-27',
        endDate: '2026-09-03',
        worklogEntries: [
          { subtaskType: 'Bug' as const, author: 'Guilherme Henrique Gibim de Mello', date: '2026-08-28', hours: 2, comment: null },
        ],
        artifact: null,
        labels: [],
        url: 'https://desenv.betha.com.br/browse/EC-11983',
        requester: null,
      },
    ];
    const activity = mapActivity({
      story: baseStory(), // testador: 'Luana de Souza Bez Batti'
      sprint,
      implStartDate: '2026-08-04',
      implLoggedHours: 5,
      bugs,
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.implLoggedHours).toBe(5);
    expect(activity.testLoggedHours).toBeNull();
    expect(activity.bugsLoggedHours).toBeCloseTo(2);
  });

  test('does not fold bug worklog hours into testLoggedHours either', () => {
    const bugs = [
      {
        key: 'EC-11983',
        title: 'Bug X',
        developer: 'Fulano',
        status: 'Em correção',
        startDate: '2026-08-27',
        endDate: '2026-09-03',
        worklogEntries: [{ subtaskType: 'Bug' as const, author: 'Luana de Souza Bez Batti', date: '2026-08-28', hours: 1.5, comment: null }],
        artifact: null,
        labels: [],
        url: 'https://desenv.betha.com.br/browse/EC-11983',
        requester: null,
      },
    ];
    const activity = mapActivity({
      story: baseStory(), // testador: 'Luana de Souza Bez Batti'
      sprint,
      implStartDate: '2026-08-04',
      testLoggedHours: 3,
      bugs,
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.testLoggedHours).toBe(3);
    expect(activity.implLoggedHours).toBeNull();
    expect(activity.bugsLoggedHours).toBeCloseTo(1.5);
  });

  test('leaves implLoggedHours/testLoggedHours null when there is no subtask yet, even with bug worklogs', () => {
    const bugs = [
      {
        key: 'EC-11983',
        title: 'Bug X',
        developer: 'Fulano',
        status: 'Em correção',
        startDate: '2026-08-27',
        endDate: '2026-09-03',
        worklogEntries: [{ subtaskType: 'Bug' as const, author: 'Guilherme Henrique Gibim de Mello', date: '2026-08-28', hours: 2, comment: null }],
        artifact: null,
        labels: [],
        url: 'https://desenv.betha.com.br/browse/EC-11983',
        requester: null,
      },
    ];
    const activity = mapActivity({
      story: baseStory(),
      sprint,
      implStartDate: '2026-08-04',
      bugs,
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.implLoggedHours).toBeNull();
    expect(activity.testLoggedHours).toBeNull();
    expect(activity.bugsLoggedHours).toBeCloseTo(2);
  });

  test('createdDate reflects the story creation date (date-only), regardless of whether implementation has started', () => {
    const activity = mapActivity({
      story: baseStory(), // created: '2026-07-08T10:26:04.000-0300' (default)
      sprint,
      implStartDate: '2026-08-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.createdDate).toBe('2026-07-08');
  });

  test('developer is always the Implementação subtask assignee, regardless of who else is assigned to other subtasks', () => {
    const activity = mapActivity({
      story: baseStory(),
      sprint,
      implStartDate: '2026-08-04',
      implementationAssignee: 'Guilherme Henrique Gibim de Mello',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.developer).toBe('Guilherme Henrique Gibim de Mello');
  });

  test('defaults developer to "-" when there is no Implementação subtask and no story assignee either', () => {
    const activity = mapActivity({
      story: baseStory(),
      sprint,
      implStartDate: null,
      implementationAssignee: null,
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.developer).toBe('-');
  });

  test('defaults developer to "-" when implementationAssignee is not provided at all', () => {
    const activity = mapActivity({
      story: baseStory(),
      sprint,
      implStartDate: null,
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.developer).toBe('-');
  });

  test('falls back to the story assignee as developer when there is no Implementação subtask yet (brand new backlog item)', () => {
    const activity = mapActivity({
      story: baseStory({ assignee: 'Moises Delfino Campos' }),
      sprint,
      implStartDate: null,
      implementationAssignee: null,
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.developer).toBe('Moises Delfino Campos');
  });

  test('falls back to the story assignee even when some other subtask already exists (e.g. a Requisitos/Protótipo), as long as there is no Implementação subtask yet', () => {
    const activity = mapActivity({
      story: baseStory({ assignee: 'Lucas Fernandes' }),
      sprint,
      implStartDate: null,
      implementationAssignee: null,
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.developer).toBe('Lucas Fernandes');
  });

  test('implementationAssignee takes priority over the story-assignee fallback', () => {
    const activity = mapActivity({
      story: baseStory({ assignee: 'Alguem Mais' }),
      sprint,
      implStartDate: '2026-08-04',
      implementationAssignee: 'Guilherme Henrique Gibim de Mello',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.developer).toBe('Guilherme Henrique Gibim de Mello');
  });

  test('defaults tester to null when the story has no testador', () => {
    const activity = mapActivity({
      story: baseStory({ testador: null }),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.tester).toBeNull();
  });

  test('passes through the story reporter as requester', () => {
    const activity = mapActivity({
      story: baseStory({ reporter: 'Marlon Mazzine dos Santos Figueiredo' }),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.requester).toBe('Marlon Mazzine dos Santos Figueiredo');
  });

  test('defaults requester to null when the story has no reporter', () => {
    const activity = mapActivity({
      story: baseStory({ reporter: null }),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.requester).toBeNull();
  });

  test('leaves bugsLoggedHours null when the activity has no bugs', () => {
    const activity = mapActivity({
      story: baseStory(),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.bugsLoggedHours).toBeNull();
  });

  test('sums every worklog entry across all bugs into bugsLoggedHours, regardless of who logged it', () => {
    const activity = mapActivity({
      story: baseStory(),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [
        bug({
          key: 'EC-11983',
          worklogEntries: [
            { subtaskType: 'Bug', author: 'Guilherme Henrique Gibim de Mello', date: '2026-08-28', hours: 2, comment: null },
            { subtaskType: 'Bug', author: 'Luana de Souza Bez Batti', date: '2026-08-29', hours: 1.5, comment: null },
          ],
        }),
        bug({
          key: 'EC-11984',
          worklogEntries: [{ subtaskType: 'Bug', author: 'Guilherme Henrique Gibim de Mello', date: '2026-09-01', hours: 3, comment: null }],
        }),
      ],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.bugsLoggedHours).toBeCloseTo(6.5);
  });

  test('reports 0 (not null) bugsLoggedHours when the activity has bugs but none has a worklog yet', () => {
    const activity = mapActivity({
      story: baseStory(),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [bug({ worklogEntries: [] })],
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.bugsLoggedHours).toBe(0);
  });

  test('splits bug worklog hours into implBugsLoggedHours/testBugsLoggedHours based on developerRoles', () => {
    const activity = mapActivity({
      story: baseStory(),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [
        bug({
          key: 'EC-11983',
          worklogEntries: [
            { subtaskType: 'Bug', author: 'Guilherme Henrique Gibim de Mello', date: '2026-08-28', hours: 2, comment: null },
            { subtaskType: 'Bug', author: 'Luana de Souza Bez Batti', date: '2026-08-29', hours: 1.5, comment: null },
          ],
        }),
        bug({
          key: 'EC-11984',
          worklogEntries: [{ subtaskType: 'Bug', author: 'Guilherme Henrique Gibim de Mello', date: '2026-09-01', hours: 3, comment: null }],
        }),
      ],
      developerRoles: new Map([
        ['Guilherme Henrique Gibim de Mello', 'dev'],
        ['Luana de Souza Bez Batti', 'tester'],
      ]),
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.implBugsLoggedHours).toBeCloseTo(5);
    expect(activity.testBugsLoggedHours).toBeCloseTo(1.5);
    expect(activity.bugsLoggedHours).toBeCloseTo(6.5);
  });

  test('keeps an unclassified bug worklog author out of the split but still counts it in bugsLoggedHours', () => {
    const activity = mapActivity({
      story: baseStory(),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [
        bug({
          worklogEntries: [{ subtaskType: 'Bug', author: 'Estagiário Sem Papel Conhecido', date: '2026-08-28', hours: 2, comment: null }],
        }),
      ],
      developerRoles: new Map(),
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.implBugsLoggedHours).toBe(0);
    expect(activity.testBugsLoggedHours).toBe(0);
    expect(activity.bugsLoggedHours).toBeCloseTo(2);
  });

  test('leaves implBugsLoggedHours/testBugsLoggedHours null when the activity has no bugs', () => {
    const activity = mapActivity({
      story: baseStory(),
      sprint,
      implStartDate: '2026-08-04',
      bugs: [],
      developerRoles: new Map([['Guilherme Henrique Gibim de Mello', 'dev']]),
      baseUrl: 'https://desenv.betha.com.br',
      today: '2026-09-08',
    });
    expect(activity.implBugsLoggedHours).toBeNull();
    expect(activity.testBugsLoggedHours).toBeNull();
  });

  describe('statusHistory', () => {
    test('includes the full status history, ending the current phase at `today` for a story still in progress', () => {
      const activity = mapActivity({
        story: baseStory({ storyPoints: 10 }),
        sprint,
        implStartDate: '2026-09-04',
        implAwaitingCodeReview: false,
        bugs: [],
        baseUrl: 'https://desenv.betha.com.br',
        today: '2026-09-08',
      });
      expect(activity.statusHistory).toEqual([
        { status: 'Ainda não iniciada', start: expect.any(String), end: '2026-09-04' },
        { status: 'Em andamento', start: '2026-09-04', end: '2026-09-08' },
      ]);
    });

    test('passes implCodeReviewEnteredAt through to computeStatusHistory', () => {
      const activity = mapActivity({
        story: baseStory({ storyPoints: 10 }),
        sprint,
        implStartDate: '2026-09-04',
        implCodeReviewEnteredAt: '2026-09-06',
        implDone: true,
        implDoneDate: '2026-09-07',
        bugs: [],
        baseUrl: 'https://desenv.betha.com.br',
        today: '2026-09-08',
      });
      expect(activity.statusHistory.map((s) => s.status)).toEqual([
        'Ainda não iniciada',
        'Em andamento',
        'Em code review',
        'Ag. início dos testes',
      ]);
    });

    // Reproduz, na pior hipótese, o cenário real que motivou o bug: `implCodeReviewEnteredAt` com
    // timestamp bruto do changelog (como o Jira de fato devolve) no MESMO dia em que `implDoneDate`
    // foi registrada. Em produção, após a correção em `fetchImplCodeReviewDate.ts`, esse valor bruto
    // nunca chega até aqui — `getImplCodeReviewEnteredAt` já devolve data truncada. Este teste
    // simula o pior caso mesmo assim para garantir que, se um timestamp bruto escapar, o segmento
    // "Em code review" não fica corrompido com a string de timestamp (comparação lexicográfica
    // '2026-09-05' < '2026-09-05T09:00:00.000-0300' é true, e o clamp de `computeStatusHistory`
    // "resolve" isso copiando o timestamp bruto pro fim do segmento). Não dá pra exigir duração >
    // 0 aqui: no mesmo dia, duas datas truncadas são necessariamente iguais (sem granularidade de
    // hora) — isso é esperado e correto, igual a todo outro sinal de data do pipeline. O que de
    // fato importa — e o que esse teste prova — é que o segmento não fica com uma string de
    // timestamp bruta no lugar de uma data `YYYY-MM-DD`.
    test('never leaks a raw timestamp into the "Em code review" segment, even in the same-day collision scenario', () => {
      const activity = mapActivity({
        story: baseStory({ storyPoints: 10 }),
        sprint,
        implStartDate: '2026-09-01',
        implCodeReviewEnteredAt: '2026-09-05',
        implDone: true,
        implDoneDate: '2026-09-05',
        bugs: [],
        baseUrl: 'https://desenv.betha.com.br',
        today: '2026-09-08',
      });
      const emCodeReview = activity.statusHistory.find((s) => s.status === 'Em code review');
      expect(emCodeReview).toBeDefined();
      expect(emCodeReview?.start).toBe('2026-09-05');
      expect(emCodeReview?.end).toBe('2026-09-05');
      expect(activity.statusHistory.every((s) => !s.start.includes('T') && !s.end.includes('T'))).toBe(true);
    });

    test('derives firstTestWorklogDate from worklogEntries for the status history boundary', () => {
      const activity = mapActivity({
        story: baseStory({ storyPoints: 10 }),
        sprint,
        implStartDate: '2026-09-01',
        implDone: true,
        implDoneDate: '2026-09-03',
        worklogEntries: [{ subtaskType: 'Teste', author: 'Fulano', date: '2026-09-05', hours: 2, comment: null }],
        bugs: [],
        baseUrl: 'https://desenv.betha.com.br',
        today: '2026-09-08',
      });
      const emTestes = activity.statusHistory.find((s) => s.status === 'Em testes');
      expect(emTestes?.start).toBe('2026-09-05');
    });

    test('"Ainda não iniciada" starts at sprintEnteredAt (not storyCreated) for a story that is not carried over', () => {
      const activity = mapActivity({
        story: baseStory({ storyPoints: 10, created: '2026-07-01T10:00:00.000-0300' }),
        sprint, // sprint.startDate é 2026-09-03
        implStartDate: '2026-09-04', // depois de sprint.startDate -> não é herdada
        sprintEnteredAt: '2026-09-03T09:00:00.000-0300',
        bugs: [],
        baseUrl: 'https://desenv.betha.com.br',
        today: '2026-09-08',
      });
      expect(activity.isCarried).toBe(false);
      expect(activity.statusHistory[0]).toEqual({ status: 'Ainda não iniciada', start: '2026-09-03', end: '2026-09-04' });
    });

    test('"Ainda não iniciada" starts at storyCreated (not sprintEnteredAt) for a carried-over story', () => {
      const activity = mapActivity({
        story: baseStory({ storyPoints: 10, created: '2026-07-01T10:00:00.000-0300' }),
        sprint, // sprint.startDate é 2026-09-03
        implStartDate: '2026-08-20', // antes de sprint.startDate -> herdada
        sprintEnteredAt: '2026-09-03T09:00:00.000-0300', // entrou na sprint ATUAL, mas é herdada
        bugs: [],
        baseUrl: 'https://desenv.betha.com.br',
        today: '2026-09-08',
      });
      expect(activity.isCarried).toBe(true);
      expect(activity.statusHistory[0]).toEqual({ status: 'Ainda não iniciada', start: '2026-07-01', end: '2026-08-20' });
    });

    test('passes emAndamentoEnteredAt through as the end of "Ainda não iniciada" / start of "Em andamento", instead of implStartDate', () => {
      const activity = mapActivity({
        story: baseStory({ storyPoints: 10 }),
        sprint,
        implStartDate: '2026-09-06', // só criou a subtarefa de Implementação bem depois
        emAndamentoEnteredAt: '2026-09-04', // mas o status da story já tinha mudado antes
        bugs: [],
        baseUrl: 'https://desenv.betha.com.br',
        today: '2026-09-08',
      });
      expect(activity.statusHistory).toEqual([
        { status: 'Ainda não iniciada', start: expect.any(String), end: '2026-09-04' },
        { status: 'Em andamento', start: '2026-09-04', end: '2026-09-08' },
      ]);
    });

    test('includes "Correção de bugs" using the dev\'s first/last bug worklog dates, excluding worklogs from non-dev roles', () => {
      const activity = mapActivity({
        story: baseStory({ storyPoints: 10 }),
        sprint,
        implStartDate: '2026-09-01',
        implDone: true,
        implDoneDate: '2026-09-03',
        testDone: true,
        testDoneDate: '2026-09-05',
        bugs: [
          bug({
            worklogEntries: [
              { subtaskType: 'Bug', author: 'Fulano (dev)', date: '2026-09-06', hours: 2, comment: null },
              { subtaskType: 'Bug', author: 'Ciclana (tester)', date: '2026-09-07', hours: 1, comment: null },
              { subtaskType: 'Bug', author: 'Fulano (dev)', date: '2026-09-08', hours: 1, comment: null },
            ],
          }),
        ],
        developerRoles: new Map([
          ['Fulano (dev)', 'dev'],
          ['Ciclana (tester)', 'tester'],
        ]),
        baseUrl: 'https://desenv.betha.com.br',
        today: '2026-09-10',
      });

      const bugFix = activity.statusHistory.find((s) => s.status === 'Correção de bugs');
      // Usa só as datas do dev (06 e 08), ignora o apontamento da tester (07).
      expect(bugFix).toEqual({ status: 'Correção de bugs', start: '2026-09-06', end: '2026-09-08' });
    });

    test('omits "Correção de bugs" when no bug worklog was logged by a dev', () => {
      const activity = mapActivity({
        story: baseStory({ storyPoints: 10 }),
        sprint,
        implStartDate: '2026-09-01',
        implDone: true,
        implDoneDate: '2026-09-03',
        testDone: true,
        testDoneDate: '2026-09-05',
        bugs: [
          bug({
            worklogEntries: [{ subtaskType: 'Bug', author: 'Ciclana (tester)', date: '2026-09-06', hours: 1, comment: null }],
          }),
        ],
        developerRoles: new Map([['Ciclana (tester)', 'tester']]),
        baseUrl: 'https://desenv.betha.com.br',
        today: '2026-09-10',
      });

      expect(activity.statusHistory.some((s) => s.status === 'Correção de bugs')).toBe(false);
    });

    test('includes "Teste de bugs" using the tester\'s first/last bug worklog dates, independent of the dev\'s', () => {
      const activity = mapActivity({
        story: baseStory({ storyPoints: 10 }),
        sprint,
        implStartDate: '2026-09-01',
        implDone: true,
        implDoneDate: '2026-09-03',
        testDone: true,
        testDoneDate: '2026-09-05',
        bugs: [
          bug({
            worklogEntries: [
              { subtaskType: 'Bug', author: 'Fulano (dev)', date: '2026-09-06', hours: 2, comment: null },
              { subtaskType: 'Bug', author: 'Ciclana (tester)', date: '2026-09-07', hours: 1, comment: null },
              { subtaskType: 'Bug', author: 'Ciclana (tester)', date: '2026-09-09', hours: 1, comment: null },
            ],
          }),
        ],
        developerRoles: new Map([
          ['Fulano (dev)', 'dev'],
          ['Ciclana (tester)', 'tester'],
        ]),
        baseUrl: 'https://desenv.betha.com.br',
        today: '2026-09-10',
      });

      const bugFix = activity.statusHistory.find((s) => s.status === 'Correção de bugs');
      const bugTest = activity.statusHistory.find((s) => s.status === 'Teste de bugs');
      expect(bugFix).toEqual({ status: 'Correção de bugs', start: '2026-09-06', end: '2026-09-06' });
      expect(bugTest).toEqual({ status: 'Teste de bugs', start: '2026-09-07', end: '2026-09-09' });
    });

    test('omits "Teste de bugs" when no bug worklog was logged by a tester', () => {
      const activity = mapActivity({
        story: baseStory({ storyPoints: 10 }),
        sprint,
        implStartDate: '2026-09-01',
        implDone: true,
        implDoneDate: '2026-09-03',
        testDone: true,
        testDoneDate: '2026-09-05',
        bugs: [
          bug({
            worklogEntries: [{ subtaskType: 'Bug', author: 'Fulano (dev)', date: '2026-09-06', hours: 2, comment: null }],
          }),
        ],
        developerRoles: new Map([['Fulano (dev)', 'dev']]),
        baseUrl: 'https://desenv.betha.com.br',
        today: '2026-09-10',
      });

      expect(activity.statusHistory.some((s) => s.status === 'Teste de bugs')).toBe(false);
    });
  });
});
