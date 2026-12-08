export const PAGE_SIZE = 20;

// Pages are 1-based everywhere in the app: the API, the URL and the pager.
export const pageSlice = <T>(items: T[], page: number, size = PAGE_SIZE): T[] =>
  items.slice((page - 1) * size, page * size);

export const totalPages = (total: number, size = PAGE_SIZE): number =>
  Math.max(1, Math.ceil(total / size));
