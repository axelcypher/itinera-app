import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Bot, Check, Link2, LogOut, Unlink } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AssistantDialog } from '../features/account/AssistantDialog';
import { api, errorMessage } from '../lib/api';
import { leavePage } from '../lib/browser';
import { keys, useConfig } from '../lib/queries';
import { useMe } from '../lib/session';
import { Menu, type MenuItem } from './ui/Menu';
import { useToast } from './ui/Toast';

export function UserMenu() {
  const me = useMe();
  const config = useConfig();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const [assistant, setAssistant] = useState(false);
  const [justLinked, setJustLinked] = useState(false);

  // Back from the provider after "verknüpfen" (`?oidc=linked`): it linked whoever is signed in there, so say who.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('oidc') !== 'linked') return;
    params.delete('oidc');
    const search = params.toString();
    navigate({ pathname: location.pathname, search: search ? `?${search}` : '', hash: location.hash }, { replace: true });
    setJustLinked(true);
    void queryClient.invalidateQueries({ queryKey: keys.config });
  }, [location, navigate, queryClient]);
  const linked = config.data?.oidc?.linked;
  useEffect(() => {
    if (!justLinked || config.isFetching || !linked) return;
    setJustLinked(false);
    const name = config.data!.oidc!.name;
    toast.info(
      `Mit ${name} verknüpft${linked.account ? `: ${linked.account}` : ''}. Nicht dein Konto? Im Benutzermenü wieder lösen.`,
    );
  }, [justLinked, config.isFetching, config.data, linked, toast]);

  const user = me.data;
  if (!user) return null;

  const logout = async () => {
    await api.logout().catch(() => undefined);
    queryClient.clear();
    queryClient.setQueryData(['me'], null);
    navigate('/login', { replace: true });
  };

  // Links this account to the provider by signing in there once: the way to use it without trusting e-mails.
  const link = async () => {
    try {
      leavePage(await api.oidcLink(`${location.pathname}${location.search}`));
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };
  const unlink = async (name: string) => {
    try {
      await api.oidcUnlink();
      await queryClient.invalidateQueries({ queryKey: keys.config });
      toast.success(`Verknüpfung mit ${name} gelöst`);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };
  const oidc = config.data?.oidc;
  const oidcItems: MenuItem[] = [];
  if (oidc?.linked) {
    const { account, canUnlink } = oidc.linked;
    oidcItems.push({
      // A state, not an action: reachable with the arrow keys and read out, but not clickable.
      label: (
        <>
          Mit {oidc.name} verknüpft{account && ' '}
          {account && <span className="block truncate text-xs">{account}</span>}
        </>
      ),
      icon: <Check className="h-4 w-4" />,
      onSelect: () => undefined,
      disabled: 'focusable',
    });
    // Not offered when the account would have no way in left (no password, or password sign-in off).
    if (canUnlink) {
      oidcItems.push({
        label: `Verknüpfung mit ${oidc.name} lösen`,
        icon: <Unlink className="h-4 w-4" />,
        onSelect: () => void unlink(oidc.name),
      });
    }
  } else if (oidc) {
    oidcItems.push({ label: `Mit ${oidc.name} verknüpfen`, icon: <Link2 className="h-4 w-4" />, onSelect: () => void link() });
  }

  return (
    <>
      <Menu
        header={user.email}
        items={[
          { label: 'KI-Assistent (MCP)', icon: <Bot className="h-4 w-4" />, onSelect: () => setAssistant(true) },
          ...oidcItems,
          'divider',
          { label: 'Abmelden', icon: <LogOut className="h-4 w-4" />, onSelect: () => void logout() },
        ]}
        trigger={({ toggle, triggerProps }) => (
          <button
            onClick={toggle}
            {...triggerProps}
            aria-label="Benutzermenü"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-100 text-sm font-bold text-brand-700 hover:bg-brand-200"
          >
            {user.name.slice(0, 1).toUpperCase()}
          </button>
        )}
      />
      <AssistantDialog open={assistant} onClose={() => setAssistant(false)} />
    </>
  );
}
