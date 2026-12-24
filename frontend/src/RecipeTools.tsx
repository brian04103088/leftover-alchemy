import { useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  CookingPot,
  ChefHat,
  Egg,
  Leaf,
  Salad,
  Sparkles,
  Soup,
  Timer,
  ClipboardCheck,
  ChevronDown,
} from "lucide-react";
import {
  api,
  type Item,
  type Mode,
  type Preference,
  type Recipe,
} from "./domain";
import { Modal } from "./Edit";
import { UsageReview, type ActualUse, type Receipt } from "./UsageReview";

export { UsageReview };

const choices = [
  ["auto", "隨心配", Sparkles],
  ["quick", "快速", Timer],
  ["soup", "湯品", Soup],
  ["light", "清爽", Salad],
  ["protein", "蛋白質", Egg],
] as const;
export function Preferences({
  value,
  change,
  disabled,
}: {
  value: Preference;
  change: (p: Preference) => void;
  disabled: boolean;
}) {
  return (
    <fieldset disabled={disabled} className="taste">
      <legend>今天想怎麼吃？</legend>
      <div>
        {choices.map(([id, title, Icon]) => (
          <button
            key={id}
            type="button"
            aria-pressed={id === value}
            onClick={() => change(id)}
          >
            <Icon />
            {title}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
export function Reason({ dish }: { dish: Recipe }) {
  return (
    <div className="reason">
      <p>
        <Leaf />
        {dish.rationale}
      </p>
      <details>
        <summary>
          <ClipboardCheck />
          查看配餐依據
          <ChevronDown />
        </summary>
        {dish.agents.length > 0 && (
          <div className="roles">
            {dish.agents.map((name) => (
              <span key={name}>
                <Check />
                {name}
              </span>
            ))}
          </div>
        )}
        {dish.checks.map((check) => (
          <p key={check}>
            <CheckCircle2 />
            {check}
          </p>
        ))}
      </details>
    </div>
  );
}
export function Guide({
  dish,
  mode,
  consumed,
  onConsumed,
  onClose,
}: {
  dish: Recipe;
  mode: Mode;
  consumed: boolean;
  onConsumed: (items: Item[]) => void;
  onClose: () => void;
}) {
  const [i, setI] = useState(0);
  const [ready, setReady] = useState<number[]>([]);
  const sending = useRef(false);
  const finish = i > dish.steps.length;
  const dismiss = () => {
    if (!sending.current) onClose();
  };
  async function confirmUsage(items: ActualUse[]) {
    if (sending.current || consumed || !dish.requestId) {
      throw Error("請先核對冰箱，這份料理無法再次送出。");
    }
    sending.current = true;
    try {
      // Keep the same id even after a timeout or after reopening this dish.
      const receipt = await api<Receipt>(mode, "consume", "POST", {
        mode,
        requestId: dish.requestId,
        items,
      });
      onConsumed(receipt.items);
      return receipt;
    } finally {
      sending.current = false;
    }
  }
  return (
    <Modal title={dish.title} onClose={dismiss}>
      <section className="guide">
        <div className="steps-meter">
          {Array.from({ length: dish.steps.length + 1 }, (_, j) => (
            <span key={j} className={i >= j ? "fill" : ""} />
          ))}
        </div>
        <div
          key={i}
          className="guide-step"
          aria-live={finish ? undefined : "polite"}
        >
          {finish ? (
            <UsageReview
              usage={dish.usage}
              onCancel={dismiss}
              consumed={consumed}
              onConfirm={confirmUsage}
            />
          ) : i === 0 ? (
            <>
              <h3>
                準備食材{" "}
                <small>
                  {ready.length} / {dish.ingredients.length}
                </small>
              </h3>
              {dish.ingredients.map((name, j) => (
                <button
                  key={j}
                  className="row"
                  onClick={() =>
                    setReady((prev) =>
                      prev.includes(j)
                        ? prev.filter((id) => id !== j)
                        : [...prev, j],
                    )
                  }
                  aria-pressed={ready.includes(j)}
                >
                  <span className="tick">{ready.includes(j) && <Check />}</span>
                  {name}
                </button>
              ))}
            </>
          ) : (
            <>
              <div className="step-badge">
                <CookingPot /> 步驟 {i} / {dish.steps.length}
              </div>
              <p className="instruction">{dish.steps[i - 1]}</p>
              {dish.steps[i] && <p className="help">接著，{dish.steps[i]}</p>}
            </>
          )}
        </div>
        {!finish && (
          <div className="actions">
            {i > 0 && (
              <button className="outline" onClick={() => setI(i - 1)}>
                <ArrowLeft />
                上一步
              </button>
            )}
            <button className="primary grow" onClick={() => setI(i + 1)}>
              {!i ? (
                <>
                  <ChefHat />
                  開始料理
                </>
              ) : i === dish.steps.length ? (
                "完成料理"
              ) : (
                <>
                  下一步
                  <ArrowRight />
                </>
              )}
            </button>
          </div>
        )}
      </section>
    </Modal>
  );
}
