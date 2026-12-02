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
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      setSession(nextSession);
      if (!nextSession) {
        setHasSpace(false);
        setLoading(false);
        return;
      }
      if (event === 'INITIAL_SESSION' || event === 'SIGNED_IN') {
        checkSpaceMembership(nextSession.user.id).then(exists => {
          setHasSpace(exists);
          setLoading(false);
        });
      }
    });

    return () => subscription.unsubscribe();
  }, []);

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
