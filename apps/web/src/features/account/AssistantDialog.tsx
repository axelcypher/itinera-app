import { useEffect, useId, useRef, useState, type FormEvent, type Ref } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Trash2 } from 'lucide-react';
import type { ApiToken, CreatedApiToken } from '@itinera/shared';
import { Button, IconButton } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { useToast } from '../../components/ui/Toast';
import { api, errorMessage } from '../../lib/api';
import { copyText } from '../../lib/browser';
import { formatTimestamp } from '../../lib/format';
import { keys } from '../../lib/queries';

export const mcpUrl = () => `${window.location.origin}/mcp`;
export const claudeCommand = (token: string) =>
  `claude mcp add --transport http --scope user itinera ${mcpUrl()} --header "Authorization: Bearer ${token}"`;

/** A read-only value with its copy button. */
function CopyField({
  label,
  value,
  copied,
  buttonRef,
}: {
  label: string;
  value: string;
  copied: string;
  buttonRef?: Ref<HTMLButtonElement>;
}) {
  const toast = useToast();
  const id = useId();
  const copy = async () => {
    if (await copyText(value)) toast.success(copied);
    else toast.error('Kopieren nicht möglich – bitte markieren und kopieren.');
  };
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-xs font-semibold uppercase tracking-wide text-ink-muted">
        {label}
      </label>
      <div className="flex gap-2">
        <input
          id={id}
          readOnly
          value={value}
          onFocus={(event) => event.currentTarget.select()}
          className="min-w-0 flex-1 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 font-mono text-xs"
        />
        <Button ref={buttonRef} variant="secondary" onClick={() => void copy()} aria-label={`${label} kopieren`}>
          <Copy className="h-4 w-4" aria-hidden />
          Kopieren
        </Button>
      </div>
    </div>
  );
}

/**
 * Personal access tokens for AI assistants (Claude Code over MCP). Like the share link, the server
 * only keeps a hash: a new token is shown once, right after it was created.
 */
export function AssistantDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const tokens = useQuery({ queryKey: keys.apiTokens, queryFn: api.apiTokens, enabled: open });
  const [name, setName] = useState('Claude Code');
  const [readOnly, setReadOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<CreatedApiToken | null>(null);
  const copyButton = useRef<HTMLButtonElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const revokeButtons = useRef(new Map<string, HTMLButtonElement>());
  /** Where focus goes once the next render is in: 'name', 'list' or the id of a token's revoke button. */
  const [focusNext, setFocusNext] = useState<string | null>(null);
  const nameId = useId();

  // The form that made the token is replaced by it: move focus to what comes next.
  useEffect(() => {
    if (created) copyButton.current?.focus();
  }, [created]);

  // The element that had focus (the "Fertig" or a revoke button) is gone after these changes.
  useEffect(() => {
    if (!focusNext) return;
    const target =
      focusNext === 'name'
        ? nameInput.current
        : focusNext === 'list'
          ? listHeading.current
          : revokeButtons.current.get(focusNext);
    target?.focus();
    setFocusNext(null);
  }, [focusNext]);

  const list = tokens.data ?? [];

  const close = () => {
    setCreated(null);
    onClose();
  };

  const create = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const token = await api.createApiToken({ name: name.trim(), readOnly });
      queryClient.setQueryData<ApiToken[]>(keys.apiTokens, (list) => [token, ...(list ?? [])]);
      setCreated(token);
      // The next token is a full one again unless asked for: no read-only one by accident, nor the reverse.
      setReadOnly(false);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (token: ApiToken) => {
    if (
      !window.confirm(`Zugriff „${token.name}“ widerrufen? Assistenten mit diesem Token kommen dann nicht mehr an deine Reisen.`)
    ) {
      return;
    }
    try {
      await api.deleteApiToken(token.id);
      const index = list.findIndex((t) => t.id === token.id);
      const neighbour = list[index + 1] ?? list[index - 1];
      queryClient.setQueryData<ApiToken[]>(keys.apiTokens, (current) => current?.filter((t) => t.id !== token.id));
      if (created?.id === token.id) setCreated(null);
      setFocusNext(neighbour?.id ?? 'list');
      toast.success(`„${token.name}“ widerrufen`);
    } catch (error) {
      toast.error(errorMessage(error));
      void queryClient.invalidateQueries({ queryKey: keys.apiTokens });
    }
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title="KI-Assistent (MCP)"
      size="lg"
      footer={
        created ? (
          <Button
            onClick={() => {
              setCreated(null);
              setFocusNext('name');
            }}
          >
            Fertig
          </Button>
        ) : (
          <Button variant="secondary" onClick={close}>
            Schließen
          </Button>
        )
      }
    >
      <div className="space-y-5 text-sm">
        <p>
          Über das Model Context Protocol (MCP) kann ein KI-Assistent wie Claude Code deine Reisen lesen und bearbeiten: Orte
          suchen und einplanen, Tage umsortieren und optimieren, Reservierungen, Ausgaben und die Merkliste pflegen. Mehr erlaubt
          der Token nicht: Reisen löschen oder teilen, Kalender-Abos, Exporte, Anhänge, Fotos, dein Konto und die Zugriffe selbst
          gehen nur hier im Browser. Ein Token „nur lesen“ ändert gar nichts.
        </p>
        <CopyField label="MCP-Adresse" value={mcpUrl()} copied="Adresse kopiert" />

        {/* Stays mounted, so screen readers hear when the token appears. */}
        <p role="status" className="sr-only">
          {created ? `Zugriffstoken „${created.name}“ erstellt.` : ''}
        </p>
        {created ? (
          <div className="space-y-3 rounded-xl border border-brand-100 bg-brand-50 p-4">
            <p className="font-semibold">
              {created.readOnly ? 'Nur-Lese-Token' : 'Token'} „{created.name}“ erstellt. Er wird nur jetzt angezeigt.
            </p>
            <CopyField label="Zugriffstoken" value={created.token} copied="Token kopiert" buttonRef={copyButton} />
            <CopyField label="Befehl für Claude Code" value={claudeCommand(created.token)} copied="Befehl kopiert" />
            <p className="text-ink-muted">
              Den Befehl im Terminal ausführen; danach kennt Claude Code den Server „itinera“ in jedem Ordner. Der Befehl samt
              Token landet dabei im Verlauf der Shell. Wer den Token hat, kann deine Reisen{' '}
              {created.readOnly ? 'lesen' : 'ändern'} – gib ihn nicht weiter und widerrufe ihn, wenn du ihn nicht mehr brauchst.
            </p>
          </div>
        ) : (
          <form onSubmit={(event) => void create(event)} className="space-y-1">
            <label htmlFor={nameId} className="block font-semibold">
              Neuer Zugriff
            </label>
            <div className="flex gap-2">
              <input
                ref={nameInput}
                id={nameId}
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={100}
                required
                data-autofocus
                aria-describedby={`${nameId}-hint`}
                className="min-w-0 flex-1 rounded-lg border border-gray-200 px-3 py-2"
              />
              <Button type="submit" loading={busy} disabled={!name.trim()}>
                Token erstellen
              </Button>
            </div>
            <p id={`${nameId}-hint`} className="text-ink-muted">
              Ein Name, an dem du den Zugriff später wiedererkennst, z. B. „Claude Code am Laptop“.
            </p>
            <label className="flex items-start gap-2 pt-2">
              <input
                type="checkbox"
                checked={readOnly}
                onChange={(event) => setReadOnly(event.target.checked)}
                className="mt-0.5 h-4 w-4 accent-brand-500"
              />
              <span>
                Nur lesen
                <span className="block text-ink-muted">
                  Der Token kann Reisen, Orte und die Merkliste ansehen, aber nichts ändern – etwa für die Karte der besuchten
                  Orte auf deiner Website.
                </span>
              </span>
            </label>
          </form>
        )}

        <section aria-labelledby={`${nameId}-list`} className="space-y-2">
          <h3 ref={listHeading} id={`${nameId}-list`} tabIndex={-1} className="font-semibold focus:outline-none">
            Aktive Zugriffe
          </h3>
          {tokens.isPending ? (
            <p className="text-ink-muted">Wird geladen …</p>
          ) : tokens.isError ? (
            <p className="text-red-600">{errorMessage(tokens.error)}</p>
          ) : list.length === 0 ? (
            <p className="text-ink-muted">Noch kein Zugriff erstellt.</p>
          ) : (
            <ul className="divide-y divide-gray-100 rounded-xl border border-gray-100">
              {list.map((token) => (
                <li key={token.id} className="flex items-center gap-3 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 font-semibold">
                      <span className="min-w-0 truncate">{token.name}</span>
                      {token.readOnly ? (
                        <span className="shrink-0 rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-ink-muted">
                          Nur lesen
                        </span>
                      ) : null}
                    </p>
                    <p className="text-xs text-ink-muted">
                      Erstellt {formatTimestamp(token.createdAt)} ·{' '}
                      {token.lastUsedAt ? `zuletzt benutzt ${formatTimestamp(token.lastUsedAt)}` : 'noch nicht benutzt'}
                    </p>
                  </div>
                  <IconButton
                    ref={(button) => {
                      if (button) revokeButtons.current.set(token.id, button);
                      else revokeButtons.current.delete(token.id);
                    }}
                    label={`„${token.name}“ widerrufen`}
                    onClick={() => void revoke(token)}
                    className="hover:text-red-600"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </IconButton>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Modal>
  );
}
