// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 틀(app/app/page.tsx)이 화면에 건네는 묶음의 형식.
 * 화면은 이것만 받는다. 상태 모듈을 직접 만들지 않고, 다른 화면을 부르지 않는다.
 */
import type { AppRoute } from "../state/use-app-route";
import type { CloseAgent } from "../state/use-close-agent";
import type { ExpenseAgent } from "../state/use-expense-agent";
import type { Fresh } from "../state/use-fresh";
import type { GroupAgent } from "../state/use-group-agent";
import type { LedgerModule } from "../state/use-ledger";
import type { Notices } from "../state/use-notices";
import type { Records } from "../state/use-records";
import type { ReturnAgent } from "../state/use-return-agent";
import type { RestoreModule } from "../state/use-restore";
import type { SpacesModule } from "../state/use-spaces";
import type { UnsavedModule } from "../state/use-unsaved";
import type { WorkspaceModule } from "../state/use-workspace";
import type { Actions } from "./actions";
import type { ScreenInputs } from "./inputs";

/** 상태 모듈과 화면 입력값. 틀이 만든다. */
export interface AppState {
  /** 기기에서 기록을 다 불러왔는지 */
  ready: boolean;
  nav: AppRoute;
  notices: Notices;
  records: Records;
  ledger: LedgerModule;
  workspace: WorkspaceModule;
  expenseAgent: ExpenseAgent;
  closeAgent: CloseAgent;
  groupAgent: GroupAgent;
  /** 되돌린 사유의 근거 찾기 */
  returnAgent: ReturnAgent;
  spaces: SpacesModule;
  /** 복구 지점 (통째로 바꾸기 직전의 모습) */
  restore: RestoreModule;
  /** 이 탭에 남겨 둔 적던 지출 */
  unsaved: UnsavedModule;
  fresh: Fresh;
  inputs: ScreenInputs;
}
/** 화면이 받는 것: 상태 모듈, 화면 입력값, 여러 화면이 함께 쓰는 동작 */
export type App = AppState & { act: Actions };
