import {
  COA_CATEGORY_TABS,
  COA_VIEW_FILTERS,
  type CoaCategoryId,
  type CoaViewId,
} from '../../lib/coaCategories';
import { cn } from '../../lib/utils';

type Props = {
  category: CoaCategoryId;
  onCategory: (id: CoaCategoryId) => void;
  view: CoaViewId;
  onView: (id: CoaViewId) => void;
};

export function CoaMinervaChrome({
  category,
  onCategory,
  view,
  onView,
}: Props) {
  return (
    <div className="coa-minerva-chrome shrink-0">
      <div className="coa-minerva-cats" role="tablist" aria-label="Account categories">
        {COA_CATEGORY_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={category === tab.id}
            className={cn('coa-minerva-cat', category === tab.id && 'is-active')}
            onClick={() => onCategory(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="coa-minerva-views" role="toolbar" aria-label="Chart of Accounts views">
        {COA_VIEW_FILTERS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={cn('coa-minerva-view', view === item.id && 'is-active')}
            onClick={() => onView(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
    </div>
  );
}
