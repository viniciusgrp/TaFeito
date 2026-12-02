export type AchievementStat = 'streak' | 'points' | 'completions' | 'onTime' | 'photos' | 'week' | 'avatar';

export type Achievement = {
  id: string;
  icon: string;
  title: string;
  subtitle: string;
  stat: AchievementStat;
  target: number;
};

export type AchievementStats = Record<AchievementStat, number>;

export type AchievementProgress = Achievement & {
  current: number;
  unlocked: boolean;
  ratio: number;
};

export const ACHIEVEMENTS: Achievement[] = [
  { id: 'streak-1', icon: '🔥', title: 'Primeiro dia', subtitle: '1 dia seguido', stat: 'streak', target: 1 },
  { id: 'streak-3', icon: '🔥', title: '3 dias', subtitle: 'seguidos', stat: 'streak', target: 3 },
  { id: 'streak-5', icon: '🔥', title: '5 dias', subtitle: 'seguidos', stat: 'streak', target: 5 },
  { id: 'streak-7', icon: '🔥', title: 'Uma semana', subtitle: '7 dias seguidos', stat: 'streak', target: 7 },
  { id: 'streak-14', icon: '🔥', title: '14 dias', subtitle: 'seguidos', stat: 'streak', target: 14 },
  { id: 'streak-21', icon: '🔥', title: '21 dias', subtitle: 'seguidos', stat: 'streak', target: 21 },
  { id: 'streak-30', icon: '🔥', title: 'Um mês', subtitle: '30 dias seguidos', stat: 'streak', target: 30 },
  { id: 'streak-60', icon: '🔥', title: '60 dias', subtitle: 'seguidos', stat: 'streak', target: 60 },
  { id: 'streak-100', icon: '🏆', title: '100 dias', subtitle: 'seguidos', stat: 'streak', target: 100 },
  { id: 'points-25', icon: '🪙', title: '25 pts', subtitle: 'acumulados', stat: 'points', target: 25 },
  { id: 'points-50', icon: '🪙', title: '50 pts', subtitle: 'acumulados', stat: 'points', target: 50 },
  { id: 'points-100', icon: '🪙', title: '100 pts', subtitle: 'acumulados', stat: 'points', target: 100 },
  { id: 'points-200', icon: '🪙', title: '200 pts', subtitle: 'acumulados', stat: 'points', target: 200 },
  { id: 'points-500', icon: '🪙', title: '500 pts', subtitle: 'acumulados', stat: 'points', target: 500 },
  { id: 'points-1000', icon: '💰', title: '1000 pts', subtitle: 'acumulados', stat: 'points', target: 1000 },
  { id: 'points-2000', icon: '💰', title: '2000 pts', subtitle: 'acumulados', stat: 'points', target: 2000 },
  { id: 'done-1', icon: '✅', title: 'Primeira', subtitle: 'tarefa feita', stat: 'completions', target: 1 },
  { id: 'done-5', icon: '✅', title: '5 feitas', subtitle: 'no total', stat: 'completions', target: 5 },
  { id: 'done-10', icon: '✅', title: '10 feitas', subtitle: 'no total', stat: 'completions', target: 10 },
  { id: 'done-25', icon: '✅', title: '25 feitas', subtitle: 'no total', stat: 'completions', target: 25 },
  { id: 'done-50', icon: '✅', title: '50 feitas', subtitle: 'no total', stat: 'completions', target: 50 },
  { id: 'done-100', icon: '✅', title: '100 feitas', subtitle: 'no total', stat: 'completions', target: 100 },
  { id: 'done-200', icon: '🌟', title: '200 feitas', subtitle: 'no total', stat: 'completions', target: 200 },
  { id: 'ontime-1', icon: '⏰', title: 'No prazo', subtitle: '1 vez', stat: 'onTime', target: 1 },
  { id: 'ontime-5', icon: '⏰', title: '5 no prazo', subtitle: 'sem atraso', stat: 'onTime', target: 5 },
  { id: 'ontime-15', icon: '⏰', title: '15 no prazo', subtitle: 'sem atraso', stat: 'onTime', target: 15 },
  { id: 'ontime-30', icon: '⏰', title: '30 no prazo', subtitle: 'sem atraso', stat: 'onTime', target: 30 },
  { id: 'photo-1', icon: '📷', title: 'Primeira', subtitle: 'foto', stat: 'photos', target: 1 },
  { id: 'photo-5', icon: '📷', title: '5 fotos', subtitle: 'de tarefas', stat: 'photos', target: 5 },
  { id: 'photo-15', icon: '📷', title: '15 fotos', subtitle: 'de tarefas', stat: 'photos', target: 15 },
  { id: 'week-3', icon: '📅', title: '3 na semana', subtitle: 'feitos nesta semana', stat: 'week', target: 3 },
  { id: 'week-7', icon: '📅', title: 'Semana cheia', subtitle: '7 feitos nesta semana', stat: 'week', target: 7 },
  { id: 'avatar', icon: '🙂', title: 'Mostrou a cara', subtitle: 'foto no perfil', stat: 'avatar', target: 1 },
];

export function evaluateAchievements(stats: AchievementStats) {
  const evaluated: AchievementProgress[] = ACHIEVEMENTS.map(achievement => {
    const current = stats[achievement.stat] ?? 0;
    const unlocked = current >= achievement.target;
    const ratio = achievement.target === 0 ? 1 : current / achievement.target;
    return { ...achievement, current, unlocked, ratio };
  });

  const unlocked = evaluated.filter(item => item.unlocked);
  const locked = evaluated.filter(item => !item.unlocked);
  const last = [...unlocked].sort((a, b) => a.ratio - b.ratio || b.target - a.target)[0] ?? null;
  const next = [...locked].sort((a, b) => b.ratio - a.ratio || a.target - b.target)[0] ?? null;

  return { evaluated, last, next };
}
