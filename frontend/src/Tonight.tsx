import {
  ArrowRight,
  CalendarClock,
  Check,
  ChevronRight,
  Leaf,
  MapPinned,
  NotebookTabs,
  PencilLine,
  Utensils,
} from "lucide-react";
import { type Item, toggle } from "./domain";
import { diets, prioritize, type Avoid } from "./priority";
import { FoodIcon } from "./Scene";
import type { ReactNode } from "react";
import "./tonight.css";

type DietProps = {
  avoid: Avoid[];
  change: (ids: Avoid[]) => void;
  disabled?: boolean;
};
export function DietChoices({ avoid, change, disabled }: DietProps) {
  return (
    <fieldset className="avoid-food" disabled={disabled}>
      <legend>
        這餐想避開什麼？<span>可複選</span>
      </legend>
      <div>
        {(Object.keys(diets) as Avoid[]).map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={avoid.includes(id)}
            onClick={() => change(toggle(avoid, id))}
          >
            {avoid.includes(id) && <Check aria-hidden />}
            {diets[id]}
          </button>
        ))}
      </div>
      {avoid.length > 0 && (
        <p>依食材名稱篩選，未辨識的品項先略過。加工品請另核對包裝成分。</p>
      )}
    </fieldset>
  );
}
type Plan = ReturnType<typeof prioritize>;
export function Tonight({
  plan,
  tools,
  children,
  preview = false,
  ...diet
}: DietProps & {
  plan: Plan;
  tools?: ReactNode;
  children: ReactNode;
  preview?: boolean;
}) {
  const { first, reason, due, expired, unknown, excluded, suggested } = plan;
  const rest = suggested.slice(1);
  return (
    <section className="card tonight" aria-label="今晚的效期推薦">
      <div className="heading">
        <h2>
          <span className="tile radar">
            <CalendarClock aria-hidden />
          </span>
          今晚先救哪一樣？
        </h2>
        {!preview && (
          <a className="text preview-link" href="#preview">
            <NotebookTabs aria-hidden />
            唯讀體驗
            <ChevronRight aria-hidden />
          </a>
        )}
      </div>
      <div className="tonight-grid">
        <div className="priority-box" aria-live="polite" aria-atomic="true">
          <div className="priority-row">
            {first ? (
              <span className="priority-icon">
                <FoodIcon name={first.name} size={62} />
              </span>
            ) : (
              <Leaf className="priority-leaf" aria-hidden />
            )}
            <div>
              <span>優先使用</span>
              <h3 data-testid="priority">
                {first ? first.name : "暫無推薦"}
                {first && (
                  <small>
                    {first.quantity} {first.unit}
                  </small>
                )}
              </h3>
            </div>
          </div>
          <p className="why">{reason}</p>
          {rest.length > 0 && (
            <p>一起用　{rest.map((x) => x.name).join("、")}</p>
          )}
        </div>
        <div className="priority-details">
          <p>
            <strong>今天到期 {due.length} 項</strong>
            {due.length > 0 && (
              <span>
                {due
                  .slice(0, 4)
                  .map((x) => x.name)
                  .join("、")}
                {due.length > 4 ? "等" : ""}
              </span>
            )}
          </p>
          {expired + unknown + excluded > 0 && (
            <p className="counts">
              未列入推薦　
              {[
                expired && "已過期 " + expired,
                unknown && "未設期限 " + unknown,
                excluded && "條件不符或未辨識 " + excluded,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}
          <DietChoices {...diet} />
        </div>
      </div>
      {tools}
      <div className="tonight-bottom">
        {!preview && (
          <span className="flow-label">
            選好食材 <ArrowRight /> 看附近 <ArrowRight /> 煮完核對用量
          </span>
        )}
        <div className="tonight-actions">{children}</div>
      </div>
    </section>
  );
}

export function TonightStart({
  items,
  today,
  avoid,
  change,
  demo,
  edit,
  select,
}: DietProps & {
  items: Item[];
  today: string;
  demo: boolean;
  edit: (i: Item | "tofu") => void;
  select: (ids: number[]) => void;
}) {
  const plan = prioritize(items, today, avoid);
  const tofu = items.find((i) => i.name === "豆腐");
  const use = () => select(plan.suggested.map((i) => i.id));
  return (
    <Tonight
      plan={plan}
      avoid={avoid}
      change={change}
      tools={
        <div className="tonight-tools">
          {demo && (
            <button className="text" onClick={() => edit(tofu ?? "tofu")}>
              <PencilLine />
              {tofu ? "修改豆腐效期" : "加入示範豆腐"}
            </button>
          )}
          {plan.first && (!demo || plan.first !== tofu) && (
            <button className="text" onClick={() => edit(plan.first!)}>
              <PencilLine />
              修改{plan.first.name}效期
            </button>
          )}
        </div>
      }
    >
      {plan.first ? (
        <>
          <a className="outline" href="#cook" onClick={use}>
            <Utensils />
            直接配餐
          </a>
          <a className="primary" href="#radar" onClick={use}>
            <MapPinned />
            下一步，看附近
            <ArrowRight />
          </a>
        </>
      ) : (
        <a className="primary" href="#fridge">
          去整理冰箱
          <ArrowRight />
        </a>
      )}
    </Tonight>
  );
}

export function FollowThrough({
  items,
  page,
  clear,
}: {
  items: Item[];
  page: "cook" | "radar";
  clear: () => void;
}) {
  if (!items.length) return null;
  return (
    <aside className="rescue-strip">
      <FoodIcon name={items[0].name} size={42} />
      <div className="grow">
        <strong>
          {page === "radar" ? "看看附近有什麼" : "煮好後，核對實際用量"}
        </strong>
        <p>
          {page === "radar"
            ? "今晚先用 " + items[0].name + "，附近商品可自由搭配。"
            : "「跟著煮」完成後，確認才會更新冰箱。"}
        </p>
      </div>
      {page === "radar" ? (
        <a className="text" href="#cook">
          去配餐
          <ArrowRight />
        </a>
      ) : (
        <button className="text" onClick={clear}>
          結束引導
        </button>
      )}
    </aside>
  );
}
