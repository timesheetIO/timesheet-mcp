/**
 * Finds the project a tool call names. timer_start and task_create take the name as the user said
 * it, so the model needs no lookup call first: a host that shows widgets adds a card to the
 * conversation for every call of a tool that has one.
 */

export interface ProjectCandidate {
  id: string;
  title: string;
  employer?: string;
}

/** One page of the API's project search, and how many projects match in total. */
export type ProjectSearch = (query: string) => Promise<{ items: ProjectCandidate[]; count: number }>;

export type ProjectMatch =
  | { project: ProjectCandidate }
  /** No project or several: `more` when the search has matches beyond the page that was loaded. */
  | { candidates: ProjectCandidate[]; more: boolean };

/** Candidates named in a refusal; a longer list would not help the model ask a better question. */
const MAX_LISTED = 10;

/** A name for comparing: lower case, without accents, spaces and punctuation. */
export function projectKey(text: string | undefined | null): string {
  return (text ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/**
 * What to search for, in order. The API matches the text as one piece (`LIKE %text%`), so
 * "first reply" does not find "FirstReply": the name without separators is tried next. The last two
 * are fragments that find "First Reply" for "firstreply"; their results only count on the title.
 */
export function projectQueries(name: string): Array<{ query: string; strict: boolean }> {
  const trimmed = name.trim();
  const words = trimmed.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const longest = words.reduce((best, word) => (word.length > best.length ? word : best), '');
  const queries = [
    { query: trimmed, strict: false },
    { query: words.join(''), strict: false },
    { query: longest, strict: true },
    { query: projectKey(trimmed).slice(0, 4), strict: true },
  ];
  const seen = new Set<string>();
  return queries.filter(({ query, strict }) => {
    const key = query.toLowerCase();
    // The name itself is always searched; a fragment of one letter would match everything
    if (query.length < (strict ? 2 : 1) || seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

/**
 * The project among the search results that the name means. The search also matches the client and
 * the description, so a title match wins. One project is only picked when nothing else competes
 * with it: a wrong pick would book time on the wrong project.
 */
export function pickProject(name: string, found: ProjectCandidate[], more: boolean, strict: boolean): ProjectMatch {
  const key = projectKey(name);
  const inTitle = found.filter((project) => projectKey(project.title).includes(key));
  const exact = inTitle.filter((project) => projectKey(project.title) === key);
  if (exact.length === 1) {
    return { project: exact[0] };
  }
  const pool = inTitle.length > 0 || strict ? inTitle : found;
  if (pool.length === 1 && !more) {
    return { project: pool[0] };
  }
  return { candidates: pool, more };
}

/** The active project a name means, or the candidates when it means none or several. */
export async function resolveProject(search: ProjectSearch, name: string): Promise<ProjectMatch> {
  for (const { query, strict } of projectQueries(name)) {
    const { items, count } = await search(query);
    const match = pickProject(name, items, count > items.length, strict);
    if ('project' in match || match.candidates.length > 0) {
      return match;
    }
  }
  return { candidates: [], more: false };
}

/**
 * What the model reads when a name did not settle on one project. `nothing` says what did not
 * happen, such as "No timer was started."
 */
export function describeUnresolvedProject(name: string, candidates: ProjectCandidate[], more: boolean, nothing: string): string {
  if (candidates.length === 0) {
    return `No active project matches "${name}". ${nothing} Ask the user which project they mean. `
      + 'project_list returns their projects without showing anything.';
  }
  const listed = candidates.slice(0, MAX_LISTED)
    .map((project) => `- ${project.title} (ID: ${project.id})${project.employer ? `, client ${project.employer}` : ''}`);
  const unlisted = more || candidates.length > MAX_LISTED ? '\nMore projects match than are listed here.' : '';
  return `Several projects match "${name}":\n${listed.join('\n')}${unlisted}\n${nothing} `
    + 'Ask the user which one they mean, then call again with its projectId.';
}

/**
 * What the model reads when the account has no active project at all, as a new account does: no
 * name can match, so the way on is to create the project. `name` is the project the call named,
 * or empty when it named none.
 */
export function describeNoProjects(name: string, nothing: string): string {
  const ask = name ? `Ask the user whether to create "${name}"` : 'Ask the user what to call their first project';
  return `The account has no active projects${name ? `, so "${name}" matches none` : ''}. ${nothing} `
    + `${ask}: project_create creates it, then call again with its projectId.`;
}
