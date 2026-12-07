// The one region every toast shows in (toast.ts shows them): portaled into `#popups`, above the app
// and its dialogs, and announced politely by Base UI's live region.
import { Toast } from '@base-ui/react/toast';
import { toastManager } from '../toast';
import { KEEP_EVENTS, popupRoot } from './popups';

export function ToastRegion() {
  return (
    <Toast.Provider toastManager={toastManager}>
      <Toast.Portal container={popupRoot()}>
        <Toast.Viewport className="toast-viewport" {...KEEP_EVENTS}>
          <Toasts />
        </Toast.Viewport>
      </Toast.Portal>
    </Toast.Provider>
  );
}

function Toasts() {
  return Toast.useToastManager().toasts.map((t) => {
    const toast = (
      <Toast.Root key={t.id} toast={t} className="toast">
        <Toast.Title render={<span />} />
        <Toast.Action />
      </Toast.Root>
    );
    return t.positionerProps ? <Toast.Positioner key={t.id} toast={t} className="ui-positioner">{toast}</Toast.Positioner> : toast;
  });
}
