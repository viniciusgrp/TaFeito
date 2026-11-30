import React, { createContext, useContext, useEffect, useState } from 'react';
import { Session } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';

type AuthContextType = {
  session: Session | null;
  loading: boolean;
  hasSpace: boolean | 'checking';
  refreshMembership: () => Promise<void>;
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);

async function checkSpaceMembership(userId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('space_members')
    .select('id')
    .eq('user_id', userId)
    .maybeSingle();
  
  if (error) {
    console.error('Error checking membership:', error);
    return false;
  }
  
  return !!data;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [hasSpace, setHasSpace] = useState<boolean | 'checking'>('checking');

  const refreshMembership = async () => {
    if (!session) return;
    setHasSpace('checking');
    const membershipExists = await checkSpaceMembership(session.user.id);
    setHasSpace(membershipExists);
  };

  useEffect(() => {
    // Get initial session
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      if (session) {
        checkSpaceMembership(session.user.id).then(exists => {
          setHasSpace(exists);
          setLoading(false);
        });
      } else {
        setHasSpace(false);
        setLoading(false);
      }
    });

    // Listen for auth changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (_event, session) => {
      setSession(session);
      if (session) {
        const membershipExists = await checkSpaceMembership(session.user.id);
        setHasSpace(membershipExists);
      } else {
        setHasSpace(false);
      }
    });

    return () => subscription.unsubscribe();
  }, [session?.user?.id]);

  return (
    <AuthContext.Provider value={{ session, loading, hasSpace, refreshMembership }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
