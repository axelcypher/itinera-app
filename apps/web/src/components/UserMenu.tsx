import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Bot, Check, Link2, LogOut } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AssistantDialog } from '../features/account/AssistantDialog';
import { api, errorMessage } from '../lib/api';
import { leavePage } from '../lib/browser';
import { useConfig } from '../lib/queries';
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
  const oidc = config.data?.oidc;
  const oidcItem: MenuItem[] = !oidc
    ? []
    : oidc.linked
      ? [{ label: `Mit ${oidc.name} verknüpft`, icon: <Check className="h-4 w-4" />, onSelect: () => undefined, disabled: true }]
      : [{ label: `Mit ${oidc.name} verknüpfen`, icon: <Link2 className="h-4 w-4" />, onSelect: () => void link() }];

  return (
    <>
      <Menu
        header={user.email}
        items={[
          { label: 'KI-Assistent (MCP)', icon: <Bot className="h-4 w-4" />, onSelect: () => setAssistant(true) },
          ...oidcItem,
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
