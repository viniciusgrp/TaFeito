import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { getInitials } from '../lib/utils';
import { COLORS } from '../lib/constants';

interface AvatarProps {
  name: string | null;
  color?: string;
  size?: number;
}

export default function Avatar({ name, color = COLORS.gold, size = 56 }: AvatarProps) {
  return (
    <View style={[styles.avatar, { backgroundColor: color, width: size, height: size, borderRadius: size / 2 }]}>
      <Text style={[styles.initials, { fontSize: size * 0.4 }]}>
        {getInitials(name)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  avatar: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  initials: {
    fontWeight: '600',
    color: COLORS.ink,
  },
});
