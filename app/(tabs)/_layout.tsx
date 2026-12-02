import React from 'react';
import { Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { COLORS } from '../../lib/constants';
import { useTopPadding } from '../../components/useTopPadding';

export default function TabLayout() {
  const headerStatusBarHeight = useTopPadding(12);

  return (
    <Tabs
      screenOptions={{
        headerStatusBarHeight,
        tabBarActiveTintColor: COLORS.primary,
        tabBarInactiveTintColor: COLORS.gray,
        tabBarStyle: {
          backgroundColor: COLORS.white,
          borderTopWidth: 0,
          elevation: 8,
          shadowColor: '#000',
          shadowOffset: { width: 0, height: -2 },
          shadowOpacity: 0.1,
          shadowRadius: 8,
          height: 60,
          paddingBottom: 8,
        },
        tabBarLabelStyle: {
          fontSize: 12,
          fontWeight: '600',
        },
        headerStyle: {
          backgroundColor: COLORS.background,
          elevation: 0,
          shadowOpacity: 0,
        },
        headerTitleStyle: {
          fontSize: 20,
          fontWeight: 'bold',
          color: COLORS.ink,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Hoje',
          headerTitle: 'Olá',
          tabBarIcon: ({ color }) => (
            <Ionicons name="home" size={24} color={String(color || COLORS.gray)} />
          ),
        }}
      />
      <Tabs.Screen
        name="familia"
        options={{
          title: 'Família',
          tabBarIcon: ({ color }) => (
            <Ionicons name="people" size={24} color={String(color || COLORS.gray)} />
          ),
        }}
      />
      <Tabs.Screen
        name="loja"
        options={{
          title: 'Loja',
          tabBarIcon: ({ color }) => (
            <Ionicons name="storefront" size={24} color={String(color || COLORS.gray)} />
          ),
        }}
      />
      <Tabs.Screen
        name="perfil"
        options={{
          title: 'Perfil',
          tabBarIcon: ({ color }) => (
            <Ionicons name="person" size={24} color={String(color || COLORS.gray)} />
          ),
        }}
      />
    </Tabs>
  );
}
