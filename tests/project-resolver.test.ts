import { describe, expect, test } from '@jest/globals';
import {
  describeNoProjects,
  describeUnresolvedProject,
  pickProject,
  projectKey,
  projectQueries,
  resolveProject,
  type ProjectCandidate,
  type ProjectSearch,
} from '../src/project-resolver.js';

const PROJECTS: ProjectCandidate[] = [
  { id: 'p1', title: 'FirstReply', employer: 'Timesheet' },
  { id: 'p2', title: 'Website Redesign', employer: 'Northwind Traders' },
  { id: 'p3', title: 'Website Relaunch', employer: 'Acme Inc.' },
  { id: 'p4', title: 'Mobile App', employer: 'Acme Inc.' },
  { id: 'p5', title: 'Büro Umzug' },
  { id: 'p6', title: 'First Aid Course' },
];

/**
 * The API's project search: the text as one piece, anywhere in the title, the client or the
 * description, without regard to case (SqlUtils.getProjectSearchString), one page at a time.
 */
function apiSearch(projects: ProjectCandidate[], pageSize = 50) {
  const queries: string[] = [];
  const search: ProjectSearch = async (query) => {
    queries.push(query);
    const needle = query.toLowerCase();
    const hits = projects.filter((p) => `${p.title}\n${p.employer ?? ''}`.toLowerCase().includes(needle));
    return { items: hits.slice(0, pageSize), count: hits.length };
  };
  return { search, queries };
}

describe('the name a project is compared by', () => {
  test('case, spaces, punctuation and accents do not count', () => {
    expect(projectKey('First Reply')).toBe('firstreply');
    expect(projectKey('first-reply')).toBe('firstreply');
    expect(projectKey('  FirstReply ')).toBe('firstreply');
    expect(projectKey('Büro Umzug')).toBe('buroumzug');
    expect(projectKey(undefined)).toBe('');
  });

  test('searches go from the name as given to fragments, without repeats', () => {
    expect(projectQueries('first reply')).toEqual([
      { query: 'first reply', strict: false },
      { query: 'firstreply', strict: false },
      { query: 'first', strict: true },
      { query: 'firs', strict: true },
    ]);
    // One word: without separators and its longest word are the name again
    expect(projectQueries('FirstReply')).toEqual([
      { query: 'FirstReply', strict: false },
      { query: 'firs', strict: true },
    ]);
    // The name itself is searched however short it is; a fragment needs two letters
    expect(projectQueries(' x ')).toEqual([{ query: 'x', strict: false }]);
    expect(projectQueries('  ')).toEqual([]);
  });
});

describe('a project by the name the user said', () => {
  test('the name as it is written', async () => {
    const { search, queries } = apiSearch(PROJECTS);
    expect(await resolveProject(search, 'FirstReply')).toEqual({ project: PROJECTS[0] });
    expect(queries).toEqual(['FirstReply']);
  });

  // The case from claude.ai: "start the first reply timer" searched "first reply" and found nothing
  test('"first reply" finds FirstReply', async () => {
    const { search, queries } = apiSearch(PROJECTS);
    expect(await resolveProject(search, 'first reply')).toEqual({ project: PROJECTS[0] });
    expect(queries).toEqual(['first reply', 'firstreply']);
  });

  test('"mobileapp" finds Mobile App, and "buro-umzug" finds Büro Umzug', async () => {
    expect(await resolveProject(apiSearch(PROJECTS).search, 'mobileapp')).toEqual({ project: PROJECTS[3] });
    expect(await resolveProject(apiSearch(PROJECTS).search, 'büro-umzug')).toEqual({ project: PROJECTS[4] });
  });

  test('part of a title is enough when only one project has it', async () => {
    expect(await resolveProject(apiSearch(PROJECTS).search, 'redesign')).toEqual({ project: PROJECTS[1] });
  });

  test('a whole title wins over titles that only contain it', async () => {
    const projects = [...PROJECTS, { id: 'p7', title: 'Website' }];
    expect(await resolveProject(apiSearch(projects).search, 'website')).toEqual({ project: projects[6] });
  });

  test('several titles: none is picked', async () => {
    expect(await resolveProject(apiSearch(PROJECTS).search, 'website')).toEqual({
      candidates: [PROJECTS[1], PROJECTS[2]],
      more: false,
    });
  });

  test('a title match wins over a match on the client only', async () => {
    const projects = [...PROJECTS, { id: 'p7', title: 'Acme onboarding', employer: 'Globex' }];
    expect(await resolveProject(apiSearch(projects).search, 'acme')).toEqual({ project: projects[6] });
  });

  test('a client with one project settles it, a client with several does not', async () => {
    expect(await resolveProject(apiSearch(PROJECTS).search, 'northwind')).toEqual({ project: PROJECTS[1] });
    expect(await resolveProject(apiSearch(PROJECTS).search, 'acme inc')).toEqual({
      candidates: [PROJECTS[2], PROJECTS[3]],
      more: false,
    });
  });

  test('a fragment search never settles on a project the name is not in', async () => {
    // "first" and "firs" find FirstReply and First Aid Course, but neither title has "firstclass"
    const { search, queries } = apiSearch(PROJECTS);
    expect(await resolveProject(search, 'first class')).toEqual({ candidates: [], more: false });
    expect(queries).toEqual(['first class', 'firstclass', 'first', 'firs']);
  });

  test('no project at all', async () => {
    expect(await resolveProject(apiSearch(PROJECTS).search, 'Payroll')).toEqual({ candidates: [], more: false });
  });

  test('one loaded match is not picked while the search has more', () => {
    expect(pickProject('web', [PROJECTS[1]], true, false)).toEqual({ candidates: [PROJECTS[1]], more: true });
    expect(pickProject('web', [PROJECTS[1]], false, false)).toEqual({ project: PROJECTS[1] });
  });
});

describe('what the model reads when the name settles on no project', () => {
  test('no match: ask, and the silent list tool is named', () => {
    const text = describeUnresolvedProject('Payroll', [], false, 'No timer was started.');
    expect(text).toMatch(/^No active project matches "Payroll"\. No timer was started\./);
    expect(text).toMatch(/project_list/);
  });

  test('several: each candidate with the ID a second call needs', () => {
    const text = describeUnresolvedProject('website', [PROJECTS[1], PROJECTS[2]], false, 'No time entry was added.');
    expect(text).toContain('- Website Redesign (ID: p2), client Northwind Traders');
    expect(text).toContain('- Website Relaunch (ID: p3), client Acme Inc.');
    expect(text).toMatch(/No time entry was added\. Ask the user which one they mean, then call again with its projectId\.$/);
    expect(text).not.toMatch(/More projects match/);
  });

  test('a long list is cut, and says so', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, title: `Client ${i}` }));
    const text = describeUnresolvedProject('client', many, false, 'No timer was started.');
    expect(text.match(/^- /gm)).toHaveLength(10);
    expect(text).toMatch(/More projects match than are listed here\./);
  });

  test('an account without projects: offer to create the one that was named', () => {
    const text = describeNoProjects('Acme', 'No timer was started.');
    expect(text).toBe(
      'The account has no active projects, so "Acme" matches none. No timer was started. '
        + 'Ask the user whether to create "Acme": project_create creates it, then call again with its projectId.'
    );
  });

  test('an account without projects and no name: ask what to call the first one', () => {
    const text = describeNoProjects('', 'No time entry was added.');
    expect(text).toMatch(/^The account has no active projects\. No time entry was added\. Ask the user what to call their first project: project_create/);
  });
});
