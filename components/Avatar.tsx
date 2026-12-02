import React from 'react';
import { View, Text, StyleSheet, Image } from 'react-native';
import { getInitials } from '../lib/utils';
import { COLORS } from '../lib/constants';
import { avatarPublicUrl } from '../lib/avatar';

interface AvatarProps {
  name: string | null;
  color?: string;
  size?: number;
  avatarPath?: string | null;
}

export default function Avatar({ name, color = COLORS.gold, size = 56, avatarPath }: AvatarProps) {
  const imageUrl = avatarPublicUrl(avatarPath);
  const frame = { width: size, height: size, borderRadius: size / 2 };

  if (imageUrl) {
    return <Image source={{ uri: imageUrl }} style={[styles.avatar, frame]} />;
  }

  return (
    <View style={[styles.avatar, frame, { backgroundColor: color }]}>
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
    overflow: 'hidden',
  },
  initials: {
    fontWeight: '600',
    color: COLORS.ink,
  },
});
