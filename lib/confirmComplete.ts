import { Alert } from 'react-native';
import { otherAssigneeName, type ListedTask } from './taskList';

export function confirmCompleteTask(
  task: Pick<ListedTask, 'assigned_to' | 'anyone_can_complete'> & {
    assigned_profile?: { full_name: string | null } | null;
  },
  currentUserId: string | null | undefined,
  onConfirm: () => void,
) {
  const name = otherAssigneeName(task, currentUserId);
  if (!name) {
    onConfirm();
    return;
  }

  Alert.alert('Concluir tarefa', `Essa tarefa é da ${name}. Quer concluir mesmo assim?`, [
    { text: 'Cancelar', style: 'cancel' },
    { text: 'Concluir', onPress: onConfirm },
  ]);
}
