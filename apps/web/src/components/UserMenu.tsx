import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Bot, LogOut } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { AssistantDialog } from '../features/account/AssistantDialog';
import { api } from '../lib/api';
import { useMe } from '../lib/session';
import { Menu } from './ui/Menu';

export function UserMenu() {
  const me = useMe();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [assistant, setAssistant] = useState(false);
  const user = me.data;
  if (!user) return null;

  const logout = async () => {
    await api.logout().catch(() => undefined);
    queryClient.clear();
    queryClient.setQueryData(['me'], null);
    navigate('/login', { replace: true });
  };

  return (
    <>
      <Menu
        header={user.email}
        items={[
          { label: 'KI-Assistent (MCP)', icon: <Bot className="h-4 w-4" />, onSelect: () => setAssistant(true) },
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
