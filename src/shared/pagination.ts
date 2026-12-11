export interface Pagination {
  page: number;
  pageSize: number;
  offset: number;
  limit: number;
}

export function parsePagination(
  query: { page?: unknown; pageSize?: unknown },
  maxPageSize = 100,
): Pagination {
  const rawPage = Number(query.page ?? 1);
  const rawSize = Number(query.pageSize ?? 25);
  const page = Number.isFinite(rawPage) && rawPage > 0 ? Math.floor(rawPage) : 1;
  const pageSize =
    Number.isFinite(rawSize) && rawSize > 0 ? Math.min(Math.floor(rawSize), maxPageSize) : 25;
  return { page, pageSize, offset: (page - 1) * pageSize, limit: pageSize };
}

export function meta(page: number, pageSize: number, total: number) {
  return {
    page,
    pageSize,
    total,
    totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
  };
}
