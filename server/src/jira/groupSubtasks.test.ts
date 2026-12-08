import { describe, expect, test } from 'vitest';
import { groupSubtasks, type RawSubtask } from './groupSubtasks.js';

function subtask(overrides: Partial<RawSubtask>): RawSubtask {
  return {
    key: 'EC-1',
    summary: 'Implementação: * Algo',
    status: 'Em andamento',
    type: 'Implementação',
    assignee: 'Fulano',
    created: '2026-08-04T17:43:32.000-0300',
    updated: '2026-09-04T14:17:29.000-0300',
    parent: { key: 'EC-11420' },
    ...overrides,
  };
}

describe('groupSubtasks', () => {
  test('uses the Implementação subtask created date (date-only) as the start date of its parent', () => {
    const { implStartByParent } = groupSubtasks([subtask({})]);
    expect(implStartByParent.get('EC-11420')).toBe('2026-08-04');
  });

  test('picks the earliest Implementação date when a parent has more than one', () => {
    const { implStartByParent } = groupSubtasks([
      subtask({ key: 'EC-1', created: '2026-08-10T00:00:00.000-0300' }),
      subtask({ key: 'EC-2', created: '2026-08-04T00:00:00.000-0300' }),
    ]);
    expect(implStartByParent.get('EC-11420')).toBe('2026-08-04');
  });

  test('ignores subtasks without a parent', () => {
    const { implStartByParent } = groupSubtasks([subtask({ parent: undefined })]);
    expect(implStartByParent.size).toBe(0);
  });

  test('ignores non-Implementação subtasks for the start date map', () => {
    const { implStartByParent } = groupSubtasks([subtask({ type: 'Requisitos' })]);
    expect(implStartByParent.size).toBe(0);
  });

  test('uses the date of the first Implementação worklog as the start date, instead of the subtask creation date', () => {
    const { implStartByParent } = groupSubtasks([
      subtask({
        created: '2026-08-04T00:00:00.000-0300',
        worklog: { worklogs: [{ author: { displayName: 'Fulano' }, started: '2026-09-11T00:00:00.000-0300', timeSpentSeconds: 3600 }] },
      }),
    ]);
    expect(implStartByParent.get('EC-11420')).toBe('2026-09-11');
  });

  test('picks the earliest Implementação worklog date when there is more than one', () => {
    const { implStartByParent } = groupSubtasks([
      subtask({
        worklog: {
          worklogs: [
            { author: { displayName: 'Fulano' }, started: '2026-09-11T00:00:00.000-0300', timeSpentSeconds: 3600 },
            { author: { displayName: 'Fulano' }, started: '2026-09-04T00:00:00.000-0300', timeSpentSeconds: 3600 },
          ],
        },
      }),
    ]);
    expect(implStartByParent.get('EC-11420')).toBe('2026-09-04');
  });

  test('picks the earliest Implementação worklog date across multiple subtasks of the same parent', () => {
    const { implStartByParent } = groupSubtasks([
      subtask({ key: 'EC-1', worklog: { worklogs: [{ author: { displayName: 'A' }, started: '2026-09-11T00:00:00.000-0300', timeSpentSeconds: 3600 }] } }),
      subtask({ key: 'EC-2', worklog: { worklogs: [{ author: { displayName: 'B' }, started: '2026-09-08T00:00:00.000-0300', timeSpentSeconds: 3600 }] } }),
    ]);
    expect(implStartByParent.get('EC-11420')).toBe('2026-09-08');
  });

  test('falls back to the subtask creation date while there is no Implementação worklog yet', () => {
    const { implStartByParent } = groupSubtasks([subtask({ created: '2026-08-04T00:00:00.000-0300', worklog: { worklogs: [] } })]);
    expect(implStartByParent.get('EC-11420')).toBe('2026-08-04');
  });

  test('does not fall back to the subtask creation date when the Implementação subtask has no assignee and no worklog yet (not really started)', () => {
    const { implStartByParent } = groupSubtasks([
      subtask({ assignee: null, created: '2026-08-04T00:00:00.000-0300', worklog: { worklogs: [] } }),
    ]);
    expect(implStartByParent.has('EC-11420')).toBe(false);
  });

  test('still uses the worklog date as the start date even if the Implementação subtask has no assignee set', () => {
    const { implStartByParent } = groupSubtasks([
      subtask({
        assignee: null,
        created: '2026-08-04T00:00:00.000-0300',
        worklog: { worklogs: [{ author: { displayName: 'Fulano' }, started: '2026-09-11T00:00:00.000-0300', timeSpentSeconds: 3600 }] },
      }),
    ]);
    expect(implStartByParent.get('EC-11420')).toBe('2026-09-11');
  });

  test('ignores Teste/Bug worklogs when picking the Implementação start date', () => {
    const { implStartByParent } = groupSubtasks([
      subtask({ key: 'EC-1', type: 'Implementação', created: '2026-08-04T00:00:00.000-0300' }),
      subtask({
        key: 'EC-2',
        type: 'Teste',
        worklog: { worklogs: [{ author: { displayName: 'Renata' }, started: '2026-08-05T00:00:00.000-0300', timeSpentSeconds: 3600 }] },
      }),
    ]);
    expect(implStartByParent.get('EC-11420')).toBe('2026-08-04');
  });

  test('flags implDoneByParent true when the Implementação subtask is Atendida', () => {
    const { implDoneByParent } = groupSubtasks([subtask({ status: 'Atendida' })]);
    expect(implDoneByParent.get('EC-11420')).toBe(true);
  });

  test('flags implDoneByParent false when the Implementação subtask is not Atendida', () => {
    const { implDoneByParent } = groupSubtasks([subtask({ status: 'Em andamento' })]);
    expect(implDoneByParent.get('EC-11420')).toBe(false);
  });

  test('flags implDoneByParent false when only some of multiple Implementação subtasks are Atendida', () => {
    const { implDoneByParent } = groupSubtasks([
      subtask({ key: 'EC-1', status: 'Atendida' }),
      subtask({ key: 'EC-2', status: 'Em andamento' }),
    ]);
    expect(implDoneByParent.get('EC-11420')).toBe(false);
  });

  test('normalizes "atendida" without accent/case when checking implDoneByParent', () => {
    const { implDoneByParent } = groupSubtasks([subtask({ status: 'ATENDIDA' })]);
    expect(implDoneByParent.get('EC-11420')).toBe(true);
  });

  test('leaves implDoneByParent unset for a parent with no Implementação subtask', () => {
    const { implDoneByParent } = groupSubtasks([subtask({ type: 'Bug' })]);
    expect(implDoneByParent.has('EC-11420')).toBe(false);
  });

  test('flags implAwaitingCodeReviewByParent true when the Implementação subtask is "Aguardando liberação para testes"', () => {
    const { implAwaitingCodeReviewByParent } = groupSubtasks([subtask({ status: 'Aguardando liberação para testes' })]);
    expect(implAwaitingCodeReviewByParent.get('EC-11420')).toBe(true);
  });

  test('normalizes accent/case when checking implAwaitingCodeReviewByParent', () => {
    const { implAwaitingCodeReviewByParent } = groupSubtasks([subtask({ status: 'AGUARDANDO LIBERACAO PARA TESTES' })]);
    expect(implAwaitingCodeReviewByParent.get('EC-11420')).toBe(true);
  });

  test('flags implAwaitingCodeReviewByParent false for any other Implementação status', () => {
    const { implAwaitingCodeReviewByParent } = groupSubtasks([subtask({ status: 'Em andamento' })]);
    expect(implAwaitingCodeReviewByParent.get('EC-11420')).toBe(false);
  });

  test('flags implAwaitingCodeReviewByParent false when only some of multiple Implementação subtasks are "Aguardando liberação para testes"', () => {
    const { implAwaitingCodeReviewByParent } = groupSubtasks([
      subtask({ key: 'EC-1', status: 'Aguardando liberação para testes' }),
      subtask({ key: 'EC-2', status: 'Em andamento' }),
    ]);
    expect(implAwaitingCodeReviewByParent.get('EC-11420')).toBe(false);
  });

  test('leaves implAwaitingCodeReviewByParent unset for a parent with no Implementação subtask', () => {
    const { implAwaitingCodeReviewByParent } = groupSubtasks([subtask({ type: 'Bug' })]);
    expect(implAwaitingCodeReviewByParent.has('EC-11420')).toBe(false);
  });

  test('records the Teste subtask assignee into testerByParent', () => {
    const { testerByParent } = groupSubtasks([subtask({ type: 'Teste', assignee: 'Renata Serafin Martinello' })]);
    expect(testerByParent.get('EC-11420')).toBe('Renata Serafin Martinello');
  });

  test('leaves testerByParent unset when the Teste subtask has no assignee', () => {
    const { testerByParent } = groupSubtasks([subtask({ type: 'Teste', assignee: null })]);
    expect(testerByParent.has('EC-11420')).toBe(false);
  });

  test('leaves testerByParent unset for a parent with no Teste subtask', () => {
    const { testerByParent } = groupSubtasks([subtask({ type: 'Implementação' })]);
    expect(testerByParent.has('EC-11420')).toBe(false);
  });

  test('records the Implementação subtask assignee into developerByParent', () => {
    const { developerByParent } = groupSubtasks([subtask({ type: 'Implementação', assignee: 'Lucas Fernandes' })]);
    expect(developerByParent.get('EC-11420')).toBe('Lucas Fernandes');
  });

  test('leaves developerByParent unset when the Implementação subtask has no assignee', () => {
    const { developerByParent } = groupSubtasks([subtask({ type: 'Implementação', assignee: null })]);
    expect(developerByParent.has('EC-11420')).toBe(false);
  });

  test('leaves developerByParent unset for a parent with no Implementação subtask (e.g. only a Protótipo subtask exists elsewhere)', () => {
    const { developerByParent } = groupSubtasks([subtask({ type: 'Teste', assignee: 'Lucas Fernandes' })]);
    expect(developerByParent.has('EC-11420')).toBe(false);
  });

  test('flags testDoneByParent true when the Teste subtask is Atendida', () => {
    const { testDoneByParent } = groupSubtasks([subtask({ type: 'Teste', status: 'Atendida' })]);
    expect(testDoneByParent.get('EC-11420')).toBe(true);
  });

  test('flags testDoneByParent false when the Teste subtask is not Atendida', () => {
    const { testDoneByParent } = groupSubtasks([subtask({ type: 'Teste', status: 'Em andamento' })]);
    expect(testDoneByParent.get('EC-11420')).toBe(false);
  });

  test('leaves testDoneByParent unset for a parent with no Teste subtask', () => {
    const { testDoneByParent } = groupSubtasks([subtask({ type: 'Implementação' })]);
    expect(testDoneByParent.has('EC-11420')).toBe(false);
  });

  test('records the Teste subtask updated date (date-only) into testDoneDateByParent', () => {
    const { testDoneDateByParent } = groupSubtasks([
      subtask({ type: 'Teste', status: 'Atendida', updated: '2026-09-09T14:17:29.000-0300' }),
    ]);
    expect(testDoneDateByParent.get('EC-11420')).toBe('2026-09-09');
  });

  test('picks the latest updated date across multiple Teste subtasks of the same parent', () => {
    const { testDoneDateByParent } = groupSubtasks([
      subtask({ key: 'EC-1', type: 'Teste', updated: '2026-09-05T00:00:00.000-0300' }),
      subtask({ key: 'EC-2', type: 'Teste', updated: '2026-09-09T00:00:00.000-0300' }),
    ]);
    expect(testDoneDateByParent.get('EC-11420')).toBe('2026-09-09');
  });

  test('falls back to the subtask updated date (date-only) into implDoneDateByParent while there is no Implementação worklog yet', () => {
    const { implDoneDateByParent } = groupSubtasks([
      subtask({ status: 'Atendida', updated: '2026-09-18T17:54:21.000-0300' }),
    ]);
    expect(implDoneDateByParent.get('EC-11420')).toBe('2026-09-18');
  });

  test('picks the latest updated date across multiple Implementação subtasks with no worklog, for implDoneDateByParent', () => {
    const { implDoneDateByParent } = groupSubtasks([
      subtask({ key: 'EC-1', updated: '2026-09-05T00:00:00.000-0300' }),
      subtask({ key: 'EC-2', updated: '2026-09-18T00:00:00.000-0300' }),
    ]);
    expect(implDoneDateByParent.get('EC-11420')).toBe('2026-09-18');
  });

  test('leaves implDoneDateByParent unset for a parent with no Implementação subtask', () => {
    const { implDoneDateByParent } = groupSubtasks([subtask({ type: 'Teste' })]);
    expect(implDoneDateByParent.has('EC-11420')).toBe(false);
  });

  test('uses the date of the last Implementação worklog, not the subtask "updated" field, for implDoneDateByParent', () => {
    // Editar um apontamento antigo (ex.: corrigir o comentário) bate o campo "updated" da subtarefa
    // para hoje, mesmo que o trabalho real (o "started" do worklog) tenha sido semanas antes — usar
    // "updated" faria "Fim dev" aparecer depois do início do teste, que já tinha apontamento antes disso.
    const { implDoneDateByParent } = groupSubtasks([
      subtask({
        updated: '2026-07-31T17:31:25.000-0300',
        worklog: {
          worklogs: [
            { author: { displayName: 'Fulano' }, started: '2026-07-02T15:00:00.000-0300', timeSpentSeconds: 13212 },
            { author: { displayName: 'Fulano' }, started: '2026-07-13T07:27:00.000-0300', timeSpentSeconds: 23004 },
          ],
        },
      }),
    ]);
    expect(implDoneDateByParent.get('EC-11420')).toBe('2026-07-13');
  });

  test('picks the latest Implementação worklog date across multiple subtasks of the same parent, for implDoneDateByParent', () => {
    const { implDoneDateByParent } = groupSubtasks([
      subtask({ key: 'EC-1', worklog: { worklogs: [{ author: { displayName: 'A' }, started: '2026-09-08T00:00:00.000-0300', timeSpentSeconds: 3600 }] } }),
      subtask({ key: 'EC-2', worklog: { worklogs: [{ author: { displayName: 'B' }, started: '2026-09-11T00:00:00.000-0300', timeSpentSeconds: 3600 }] } }),
    ]);
    expect(implDoneDateByParent.get('EC-11420')).toBe('2026-09-11');
  });

  test('groups Bug subtasks under their parent key as BugSubtask entries', () => {
    const { bugsByParent } = groupSubtasks([
      subtask({
        key: 'EC-11983',
        summary: '[Protótipo] Modos de operação',
        status: 'Disponível para testes',
        type: 'Bug',
        assignee: 'Guilherme Mello',
        created: '2026-08-27T15:48:13.000-0300',
        updated: '2026-09-08T14:34:10.000-0300',
        parent: { key: 'EC-11420' },
      }),
    ]);
    expect(bugsByParent.get('EC-11420')).toEqual([
      {
        key: 'EC-11983',
        title: '[Protótipo] Modos de operação',
        developer: 'Guilherme Mello',
        status: 'Disponível para testes',
        startDate: '2026-08-27',
        endDate: '2026-09-08',
        worklogEntries: [],
        artifact: null,
        labels: [],
        url: '/browse/EC-11983',
        requester: null,
      },
    ]);
  });

  test('passes through the bug reporter displayName as requester', () => {
    const { bugsByParent } = groupSubtasks([
      subtask({ key: 'EC-11983', type: 'Bug', reporter: { displayName: 'Carlos Solicitante' } }),
    ]);
    expect(bugsByParent.get('EC-11420')?.[0].requester).toBe('Carlos Solicitante');
  });

  test('builds the bug url from the given baseUrl', () => {
    const { bugsByParent } = groupSubtasks([subtask({ key: 'EC-11983', type: 'Bug' })], 'https://desenv.betha.com.br');
    expect(bugsByParent.get('EC-11420')?.[0].url).toBe('https://desenv.betha.com.br/browse/EC-11983');
  });

  test('classifies the bug artifact as "requisito" when customfield_10232 is "Requisitos"', () => {
    const { bugsByParent } = groupSubtasks([
      subtask({ key: 'EC-11983', type: 'Bug', customfield_10232: { value: 'Requisitos', id: '10295' } }),
    ]);
    expect(bugsByParent.get('EC-11420')?.[0].artifact).toBe('requisito');
  });

  test('classifies the bug artifact as "implementacao" when customfield_10232 is "Solução"', () => {
    const { bugsByParent } = groupSubtasks([
      subtask({ key: 'EC-11983', type: 'Bug', customfield_10232: { value: 'Solução', id: '10296' } }),
    ]);
    expect(bugsByParent.get('EC-11420')?.[0].artifact).toBe('implementacao');
  });

  test('leaves the bug artifact null when customfield_10232 is absent', () => {
    const { bugsByParent } = groupSubtasks([subtask({ key: 'EC-11983', type: 'Bug' })]);
    expect(bugsByParent.get('EC-11420')?.[0].artifact).toBeNull();
  });

  test('attaches the bug labels', () => {
    const { bugsByParent } = groupSubtasks([
      subtask({ key: 'EC-11983', type: 'Bug', labels: ['bug_devolvido', 'bug_impeditivo'] }),
    ]);
    expect(bugsByParent.get('EC-11420')?.[0].labels).toEqual(['bug_devolvido', 'bug_impeditivo']);
  });

  test('defaults the bug labels to an empty array when absent', () => {
    const { bugsByParent } = groupSubtasks([subtask({ key: 'EC-11983', type: 'Bug' })]);
    expect(bugsByParent.get('EC-11420')?.[0].labels).toEqual([]);
  });

  test('ignores a worklog entry of 5 minutes or less entirely, both from the hour total and from worklogEntries', () => {
    const { implLoggedHoursByParent, worklogEntriesByParent } = groupSubtasks([
      subtask({
        worklog: { worklogs: [{ author: { displayName: 'Fulano' }, started: '2026-09-08T00:00:00.000-0300', timeSpentSeconds: 300 }] },
      }),
    ]);
    expect(implLoggedHoursByParent.get('EC-11420')).toBe(0);
    expect(worklogEntriesByParent.get('EC-11420') ?? []).toEqual([]);
  });

  test('keeps a worklog entry of more than 5 minutes', () => {
    const { implLoggedHoursByParent, worklogEntriesByParent } = groupSubtasks([
      subtask({
        worklog: { worklogs: [{ author: { displayName: 'Fulano' }, started: '2026-09-08T00:00:00.000-0300', timeSpentSeconds: 301 }] },
      }),
    ]);
    expect(implLoggedHoursByParent.get('EC-11420')).toBeCloseTo(301 / 3600);
    expect(worklogEntriesByParent.get('EC-11420')).toHaveLength(1);
  });

  test('ignores a negligible worklog when picking the Implementação start date, using the next real one instead', () => {
    const { implStartByParent } = groupSubtasks([
      subtask({
        created: '2026-08-04T00:00:00.000-0300',
        worklog: {
          worklogs: [
            { author: { displayName: 'Fulano' }, started: '2026-09-04T00:00:00.000-0300', timeSpentSeconds: 300 },
            { author: { displayName: 'Fulano' }, started: '2026-09-11T00:00:00.000-0300', timeSpentSeconds: 3600 },
          ],
        },
      }),
    ]);
    expect(implStartByParent.get('EC-11420')).toBe('2026-09-11');
  });

  test('ignores a negligible Bug worklog entry too', () => {
    const { worklogEntriesByParent, bugsByParent } = groupSubtasks([
      subtask({
        key: 'EC-1983',
        type: 'Bug',
        worklog: { worklogs: [{ author: { displayName: 'Fulano' }, started: '2026-09-08T00:00:00.000-0300', timeSpentSeconds: 200 }] },
      }),
    ]);
    expect(worklogEntriesByParent.get('EC-11420') ?? []).toEqual([]);
    expect(bugsByParent.get('EC-11420')?.[0].worklogEntries).toEqual([]);
  });

  test('returns an empty bugs array for a parent with no bugs', () => {
    const { bugsByParent } = groupSubtasks([subtask({ type: 'Implementação' })]);
    expect(bugsByParent.get('EC-11420')).toBeUndefined();
  });

  test('sums worklog hours from the Implementação subtask into implLoggedHoursByParent', () => {
    const { implLoggedHoursByParent } = groupSubtasks([
      subtask({
        worklog: {
          worklogs: [
            { author: { displayName: 'Fulano' }, started: '2026-09-08T16:57:00.000-0300', timeSpentSeconds: 15300 },
          ],
        },
      }),
    ]);
    expect(implLoggedHoursByParent.get('EC-11420')).toBeCloseTo(15300 / 3600);
  });

  test('sums worklog hours across multiple Implementação subtasks of the same parent', () => {
    const { implLoggedHoursByParent } = groupSubtasks([
      subtask({ key: 'EC-1', worklog: { worklogs: [{ author: { displayName: 'A' }, started: '2026-09-08T00:00:00.000-0300', timeSpentSeconds: 3600 }] } }),
      subtask({ key: 'EC-2', worklog: { worklogs: [{ author: { displayName: 'B' }, started: '2026-09-09T00:00:00.000-0300', timeSpentSeconds: 7200 }] } }),
    ]);
    expect(implLoggedHoursByParent.get('EC-11420')).toBeCloseTo(3);
  });

  test('sums worklog hours from the Teste subtask into testLoggedHoursByParent, separately from Implementação', () => {
    const { implLoggedHoursByParent, testLoggedHoursByParent } = groupSubtasks([
      subtask({
        key: 'EC-1',
        type: 'Implementação',
        worklog: { worklogs: [{ author: { displayName: 'A' }, started: '2026-09-08T00:00:00.000-0300', timeSpentSeconds: 3600 }] },
      }),
      subtask({
        key: 'EC-2',
        type: 'Teste',
        worklog: { worklogs: [{ author: { displayName: 'B' }, started: '2026-09-09T00:00:00.000-0300', timeSpentSeconds: 1800 }] },
      }),
    ]);
    expect(implLoggedHoursByParent.get('EC-11420')).toBeCloseTo(1);
    expect(testLoggedHoursByParent.get('EC-11420')).toBeCloseTo(0.5);
  });

  test('leaves implLoggedHoursByParent/testLoggedHoursByParent unset for a parent with no subtasks of that type', () => {
    const { implLoggedHoursByParent, testLoggedHoursByParent } = groupSubtasks([subtask({ type: 'Bug' })]);
    expect(implLoggedHoursByParent.has('EC-11420')).toBe(false);
    expect(testLoggedHoursByParent.has('EC-11420')).toBe(false);
  });

  test('registers 0 logged hours (not unset) for a subtask that exists but has no worklog entries', () => {
    const { implLoggedHoursByParent } = groupSubtasks([subtask({})]);
    expect(implLoggedHoursByParent.get('EC-11420')).toBe(0);
  });

  test('collects worklogEntries from both Implementação and Teste subtasks, sorted by date', () => {
    const { worklogEntriesByParent } = groupSubtasks([
      subtask({
        key: 'EC-1',
        type: 'Implementação',
        worklog: {
          worklogs: [{ author: { displayName: 'Fulano' }, started: '2026-09-09T00:00:00.000-0300', timeSpentSeconds: 3600, comment: 'Impl' }],
        },
      }),
      subtask({
        key: 'EC-2',
        type: 'Teste',
        worklog: {
          worklogs: [{ author: { displayName: 'Ciclana' }, started: '2026-09-08T00:00:00.000-0300', timeSpentSeconds: 1800, comment: 'Teste' }],
        },
      }),
    ]);
    expect(worklogEntriesByParent.get('EC-11420')).toEqual([
      { subtaskType: 'Teste', author: 'Ciclana', date: '2026-09-08', hours: 0.5, comment: 'Teste' },
      { subtaskType: 'Implementação', author: 'Fulano', date: '2026-09-09', hours: 1, comment: 'Impl' },
    ]);
  });

  test('defaults comment to null when a worklog entry has none', () => {
    const { worklogEntriesByParent } = groupSubtasks([
      subtask({ worklog: { worklogs: [{ author: { displayName: 'Fulano' }, started: '2026-09-08T00:00:00.000-0300', timeSpentSeconds: 3600 }] } }),
    ]);
    expect(worklogEntriesByParent.get('EC-11420')?.[0].comment).toBeNull();
  });

  test('decodes literal \\uXXXX escape sequences in a worklog comment (caso real: comentário vindo do Jira com acentos escapados como texto, não decodificados)', () => {
    const { worklogEntriesByParent } = groupSubtasks([
      subtask({
        worklog: {
          worklogs: [
            {
              author: { displayName: 'Fulano' },
              started: '2026-09-08T00:00:00.000-0300',
              timeSpentSeconds: 3600,
              comment: 'Continuidade da valida\\u00e7\\u00e3o dos cen\\u00e1rios',
            },
          ],
        },
      }),
    ]);
    expect(worklogEntriesByParent.get('EC-11420')?.[0].comment).toBe('Continuidade da validação dos cenários');
  });

  test('leaves a comment without any escape sequence untouched', () => {
    const { worklogEntriesByParent } = groupSubtasks([
      subtask({
        worklog: {
          worklogs: [{ author: { displayName: 'Fulano' }, started: '2026-09-08T00:00:00.000-0300', timeSpentSeconds: 3600, comment: 'Comentário normal' }],
        },
      }),
    ]);
    expect(worklogEntriesByParent.get('EC-11420')?.[0].comment).toBe('Comentário normal');
  });

  test('attaches the Bug subtask worklog entries onto its BugSubtask entry', () => {
    const { bugsByParent } = groupSubtasks([
      subtask({
        key: 'EC-11983',
        type: 'Bug',
        worklog: {
          worklogs: [{ author: { displayName: 'Fulano' }, started: '2026-09-08T00:00:00.000-0300', timeSpentSeconds: 3600, comment: 'Correção' }],
        },
      }),
    ]);
    expect(bugsByParent.get('EC-11420')?.[0].worklogEntries).toEqual([
      { subtaskType: 'Bug', author: 'Fulano', date: '2026-09-08', hours: 1, comment: 'Correção' },
    ]);
  });

  test('includes Bug worklog entries in the parent activity worklogEntriesByParent list too', () => {
    const { worklogEntriesByParent } = groupSubtasks([
      subtask({
        key: 'EC-11983',
        type: 'Bug',
        worklog: {
          worklogs: [{ author: { displayName: 'Fulano' }, started: '2026-09-08T00:00:00.000-0300', timeSpentSeconds: 3600 }],
        },
      }),
    ]);
    expect(worklogEntriesByParent.get('EC-11420')).toEqual([
      { subtaskType: 'Bug', author: 'Fulano', date: '2026-09-08', hours: 1, comment: null },
    ]);
  });

  test('a Bug with no worklog gets an empty worklogEntries array', () => {
    const { bugsByParent } = groupSubtasks([subtask({ key: 'EC-11983', type: 'Bug' })]);
    expect(bugsByParent.get('EC-11420')?.[0].worklogEntries).toEqual([]);
  });

  describe('implSubtaskKeysByParent', () => {
    test('collects every Implementação subtask key per parent story', () => {
      const subtasks = [
        subtask({ key: 'EC-10', type: 'Implementação', parent: { key: 'EC-1' } }),
        subtask({ key: 'EC-11', type: 'Teste', parent: { key: 'EC-1' } }),
      ];
      const { implSubtaskKeysByParent } = groupSubtasks(subtasks);
      expect(implSubtaskKeysByParent.get('EC-1')).toEqual(['EC-10']);
    });

    test('supports more than one Implementação subtask for the same story', () => {
      const subtasks = [
        subtask({ key: 'EC-10', type: 'Implementação', parent: { key: 'EC-1' } }),
        subtask({ key: 'EC-12', type: 'Implementação', parent: { key: 'EC-1' } }),
      ];
      const { implSubtaskKeysByParent } = groupSubtasks(subtasks);
      expect(implSubtaskKeysByParent.get('EC-1')).toEqual(['EC-10', 'EC-12']);
    });

    test('has no entry for a story with no Implementação subtask', () => {
      const subtasks = [subtask({ key: 'EC-11', type: 'Teste', parent: { key: 'EC-1' } })];
      const { implSubtaskKeysByParent } = groupSubtasks(subtasks);
      expect(implSubtaskKeysByParent.has('EC-1')).toBe(false);
    });
  });
});
