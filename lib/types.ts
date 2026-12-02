export type ReminderTone = 'leve' | 'firme';
export type TaskType = 'casa' | 'pessoal';
export type TaskRecurrence = 'nao_repete' | 'diaria' | 'semanal' | 'mensal' | 'personalizada';
export type TaskPriority = 'baixa' | 'media' | 'alta';
export type TaskStatus = 'pending' | 'completed' | 'skipped';
export type SpaceRole = 'owner' | 'member';
export type ActivityType = 'task_completed' | 'task_created' | 'reward_redeemed' | 'member_joined';

export interface Profile {
  id: string;
  email: string;
  full_name: string | null;
  avatar_color: string;
  avatar_path: string | null;
  reminder_tone: ReminderTone;
  reminder_enabled: boolean;
  nudge_when_late: boolean;
  created_at: string;
  updated_at: string;
}

export interface Space {
  id: string;
  name: string;
  invite_code: string;
  owner_id: string;
  points_baixa: number;
  points_media: number;
  points_alta: number;
  created_at: string;
  updated_at: string;
}

export interface SpaceMember {
  id: string;
  space_id: string;
  user_id: string;
  role: SpaceRole;
  points: number;
  personal_points: number;
  current_streak: number;
  longest_streak: number;
  last_completion_date: string | null;
  joined_at: string;
  profile?: Profile;
}

export interface Task {
  id: string;
  space_id: string;
  title: string;
  description: string | null;
  type: TaskType;
  assigned_to: string | null;
  anyone_can_complete: boolean;
  due_date: string | null;
  recurrence: TaskRecurrence;
  recurrence_interval: number | null;
  priority: TaskPriority;
  custom_points: number | null;
  reminder_time: string | null;
  reminder_enabled: boolean;
  status: TaskStatus;
  completed_at: string | null;
  completed_by: string | null;
  created_by: string;
  parent_task_id: string | null;
  created_at: string;
  updated_at: string;
  assigned_profile?: Profile;
  completed_profile?: Profile;
}

export interface TaskCompletion {
  id: string;
  task_id: string;
  space_id: string;
  completed_by: string;
  photo_path: string | null;
  points_awarded: number;
  was_on_time: boolean;
  completed_at: string;
  profile?: Profile;
  task?: Pick<Task, 'id' | 'title' | 'type'>;
}

export interface Activity {
  id: string;
  space_id: string;
  user_id: string;
  activity_type: ActivityType;
  task_id: string | null;
  reward_id: string | null;
  metadata: any;
  created_at: string;
  profile?: Profile;
  task?: Task;
}

export type RewardLimitPeriod = 'nenhum' | 'semana' | 'mes';
export type RewardScope = 'familia' | 'pessoal';

export interface Reward {
  id: string;
  space_id: string;
  title: string;
  description: string | null;
  cost: number;
  reward_scope: RewardScope;
  max_redemptions: number | null;
  period_limit: number | null;
  limit_period: RewardLimitPeriod;
  created_by: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface Redemption {
  id: string;
  reward_id: string;
  space_id: string;
  redeemed_by: string;
  cost: number;
  redeemed_at: string;
  profile?: Profile;
  reward?: Reward;
}

export interface WeeklyRanking {
  id: string;
  space_id: string;
  user_id: string;
  week_start: string;
  week_end: string;
  points: number;
  tasks_completed: number;
  rank: number | null;
  created_at: string;
  profile?: Profile;
}
