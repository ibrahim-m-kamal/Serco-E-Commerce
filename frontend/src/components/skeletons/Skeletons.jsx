import Skeleton from "react-loading-skeleton";

export function PageSkeleton() {
  return (
    <div className="py-3" aria-busy="true" aria-label="Loading page">
      <Skeleton height={32} width="40%" className="mb-3" />
      <Skeleton count={4} className="mb-2" />
    </div>
  );
}

export function TableSkeleton({ rows = 5 }) {
  return (
    <div className="py-2" aria-busy="true" aria-label="Loading table">
      <Skeleton height={36} className="mb-2" />
      <Skeleton count={rows} height={28} className="mb-1" />
    </div>
  );
}

export function ProductSkeleton() {
  return (
    <div className="th-card" aria-busy="true" aria-label="Loading product">
      <Skeleton height={160} className="mb-3" />
      <Skeleton height={20} width="75%" className="mb-2" />
      <Skeleton height={16} width="40%" />
    </div>
  );
}
