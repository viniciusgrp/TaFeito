# Tá Feito

Aplicativo mobile de gerenciamento de tarefas familiares e pessoais com gamificação. Criado com **Expo (React Native)** e **Supabase**.

## 📱 Sobre o Aplicativo

Tá Feito é um app para gerenciar tarefas da casa e da vida pessoal, compartilhado com a família. Os membros ganham pontos ao completar tarefas, mantêm sequências (streaks) diárias, competem em um ranking semanal e podem resgatar recompensas na loja da família.

### Funcionalidades Principais

- ✅ **Autenticação**: Cadastro e login com email/senha
- 🏠 **Espaços**: Crie seu próprio espaço ou entre em um espaço familiar via código de convite
- 📋 **Tarefas**: Crie tarefas do tipo Casa ou Pessoal com prazo, prioridade, recorrência e lembretes
- 🎯 **Gamificação**: Ganhe pontos ao completar tarefas, mantenha sequências diárias
- 👨‍👩‍👧‍👦 **Ranking Semanal**: Veja quem está fazendo mais tarefas na família (reinicia todo domingo)
- 🏪 **Loja de Recompensas**: Resgate recompensas usando seus pontos
- 📸 **Fotos**: Anexe fotos ao completar tarefas da casa (armazenadas no Supabase Storage)
- 🔔 **Lembretes**: Notificações locais para lembrar das tarefas (MVP usa local notifications)

## 🛠️ Stack Tecnológica

- **Frontend**: Expo (React Native) com TypeScript
- **Roteamento**: Expo Router (file-based routing)
- **Backend**: Supabase (PostgreSQL + Auth + Storage)
- **UI**: React Native com componentes customizados
- **Datas**: date-fns com localização pt-BR
- **Notificações**: expo-notifications (local)
- **Imagens**: expo-image-picker + Supabase Storage

## 📦 Pré-requisitos

- Node.js 18+ e npm
- Expo CLI (`npm install -g expo-cli`)
- Para Android: Android Studio + emulador ou dispositivo físico
- Para iOS: macOS com Xcode (ou use Expo Go)
- Conta no Supabase (https://supabase.com)

## 🚀 Como Rodar o Projeto

### 1. Instalar Dependências

```bash
npm install
```

### 2. Configurar o Supabase

Este projeto **não** cria automaticamente o projeto Supabase. Você precisa criar manualmente e aplicar as migrations.

#### 2.1. Criar Projeto no Supabase

1. Acesse https://supabase.com e crie um novo projeto
2. Aguarde o provisionamento do projeto
3. Vá em **Settings > API** e copie:
   - `Project URL` (ex: `https://seu-projeto-id.supabase.co`)
   - `anon public` key

#### 2.2. Aplicar Migrations ao Banco de Dados

Você tem duas opções:

**Opção A: Via Dashboard do Supabase (recomendado para MVP)**

1. Vá em **SQL Editor** no dashboard do Supabase
2. Abra o arquivo `supabase/migrations/20241130000001_initial_schema.sql`
3. Copie todo o conteúdo
4. Cole no SQL Editor e clique em **Run**

**Opção B: Via Supabase CLI (para desenvolvimento local)**

```bash
# Instalar Supabase CLI
npm install -g supabase

# Fazer login
supabase login

# Linkar ao projeto (você será solicitado a escolher o projeto)
supabase link --project-ref SEU_PROJECT_ID

# Aplicar migrations
supabase db push
```

#### 2.3. Configurar Variáveis de Ambiente

1. Copie o arquivo `.env.example` para `.env`:

```bash
cp .env.example .env
```

2. Edite `.env` e preencha com suas credenciais do Supabase:

```env
EXPO_PUBLIC_SUPABASE_URL=https://seu-projeto-id.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=sua-chave-anon-aqui
```

### 3. Iniciar o Aplicativo

```bash
# Iniciar o Metro bundler
npm start

# Ou diretamente no Android
npm run android

# Ou no iOS (apenas macOS)
npm run ios
```

### 4. Testar no Dispositivo

- **Com Expo Go**: Escaneie o QR code que aparece no terminal
- **Com Emulador Android**: Pressione `a` no terminal
- **Com Simulador iOS**: Pressione `i` no terminal (apenas macOS)

## 🗂️ Estrutura do Projeto

```
tá-feito/
├── app/                      # Screens (file-based routing via expo-router)
│   ├── (tabs)/              # Tab screens
│   │   ├── _layout.tsx      # Tab layout
│   │   ├── index.tsx        # Hoje (Home)
│   │   ├── familia.tsx      # Família
│   │   ├── loja.tsx         # Loja de Recompensas
│   │   └── perfil.tsx       # Perfil
│   ├── auth/                # Autenticação
│   │   ├── login.tsx
│   │   └── signup.tsx
│   ├── task/                # Tarefas
│   │   ├── [id].tsx         # Detalhe da tarefa
│   │   └── new.tsx          # Nova tarefa
│   ├── _layout.tsx          # Root layout
│   └── onboarding.tsx       # Onboarding
├── components/              # Componentes reutilizáveis
│   ├── Avatar.tsx
│   ├── Button.tsx
│   └── Card.tsx
├── lib/                     # Utilitários e configurações
│   ├── supabase.ts         # Cliente Supabase
│   ├── types.ts            # TypeScript types
│   ├── constants.ts        # Constantes (cores, pontos, etc.)
│   └── utils.ts            # Funções auxiliares
├── supabase/               # Migrations e config do Supabase
│   ├── config.toml         # Config local do Supabase CLI
│   └── migrations/
│       └── 20241130000001_initial_schema.sql
├── .env.example            # Exemplo de variáveis de ambiente
├── app.json                # Configuração do Expo
├── package.json
└── README.md
```

## 🗄️ Banco de Dados

O esquema do banco de dados está em `supabase/migrations/20241130000001_initial_schema.sql`.

### Principais Tabelas

- **profiles**: Perfis de usuários (extends auth.users)
- **spaces**: Espaços/famílias
- **space_members**: Membros de cada espaço (com pontos, streaks)
- **tasks**: Tarefas (com tipo, prioridade, recorrência, etc.)
- **task_completions**: Histórico de conclusões (com fotos e pontos)
- **activity**: Feed de atividades
- **rewards**: Loja de recompensas
- **redemptions**: Resgates de recompensas
- **weekly_rankings**: Rankings semanais (snapshot aos domingos)

### RLS (Row Level Security)

Todas as tabelas têm **RLS habilitado** com políticas para garantir que:
- Usuários só veem dados dos espaços dos quais são membros
- Membros podem criar tarefas e resgatar recompensas apenas em seus espaços
- Storage de fotos é protegido por RLS

### Funções SQL

- `update_user_streak()`: Atualiza a sequência diária do usuário
- `calculate_task_points()`: Calcula pontos baseado em prioridade e pontualidade
- `on_task_completed()`: Trigger que atualiza pontos e streaks ao completar tarefa
- `reset_weekly_rankings()`: Para ser chamada todo domingo via cron (ainda não implementado)
- `create_recurring_tasks()`: Cria novas instâncias de tarefas recorrentes (ainda não implementado)

## 🎨 Design

O app usa uma paleta de cores quente e acolhedora:

- **Background**: `#F7F3EC` (off-white quente)
- **Primary**: `#E25B45` (coral/terracota)
- **Success**: `#90B494` (sage green)
- **Gold**: `#E8B84A` (ouro suave)
- **Ink**: `#1C1917` (preto suave)

## 🔔 Lembretes e Notificações

**MVP**: Usa `expo-notifications` para notificações locais agendadas no dispositivo.

**Futuro**: Migrar para Expo Push Notifications + cron job no Supabase para enviar notificações do servidor.

## 🚧 TODOs e Melhorias Futuras

- [ ] Implementar upload e exibição real de fotos (atualmente é placeholder)
- [ ] Implementar cron job no Supabase para reset semanal de ranking (domingos)
- [ ] Implementar geração automática de tarefas recorrentes
- [ ] Migrar de notificações locais para Expo Push Notifications
- [ ] Adicionar edição de tarefas
- [ ] Adicionar filtros e busca de tarefas
- [ ] Melhorar tratamento de erros e loading states
- [ ] Adicionar testes unitários e E2E
- [ ] Implementar dark mode
- [ ] Adicionar animações e transições
- [ ] Implementar conquistas (achievements)

## 📝 Notas Importantes

1. **Nenhum projeto Supabase é criado automaticamente**. Você deve criar manualmente e aplicar as migrations.
2. **Sem secrets commitados**. Todas as credenciais vão em `.env` (que está no `.gitignore`).
3. **App funciona sem credenciais**: Se as variáveis de ambiente não estiverem configuradas, o app mostra uma tela de setup em vez de crashar.
4. **Android first**: O app foi desenvolvido pensando primeiro em Android, mas funciona bem no iOS também.
5. **Timezone**: O timezone padrão é `America/Sao_Paulo` (Brasil).
6. **Storage de fotos**: As fotos são armazenadas no bucket `task-photos` no Supabase Storage com RLS.

## 🤝 Contribuindo

Este é um projeto MVP. Para contribuir:

1. Fork o projeto
2. Crie uma branch para sua feature (`git checkout -b feature/nova-feature`)
3. Commit suas mudanças (`git commit -m 'Adiciona nova feature'`)
4. Push para a branch (`git push origin feature/nova-feature`)
5. Abra um Pull Request

## 📄 Licença

Este projeto está sob a licença MIT. Veja o arquivo [LICENSE](LICENSE) para mais detalhes.

## 👤 Autor

**Vinicius** - Proprietário do projeto

---

**Tá Feito** - Tarefas da casa e da vida, no prazo. ✅
