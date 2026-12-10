import React, { useState, useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Image,
  TextInput,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Alert
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { THEME } from '../constants/theme';
import { UpcomingGame } from '../types';
import { mobileApi } from '../services/api';
import { triggerHaptic } from '../utils/haptics';

interface CorrectScorePickerModalProps {
  visible: boolean;
  game: UpcomingGame | null;
  initialScore?: { homeScore: number; awayScore: number } | null;
  initialReason?: string;
  onClose: () => void;
  onSave: (score: { homeScore: number; awayScore: number }, reason: string) => void;
  onClear?: () => void;
}

const TeamCrest: React.FC<{ name: string; logoUrl?: string }> = ({ name, logoUrl }) => {
  const [hasError, setHasError] = useState(false);

  if (logoUrl && !hasError) {
    return (
      <Image
        source={{ uri: logoUrl }}
        style={styles.teamLogo}
        resizeMode="contain"
        onError={() => setHasError(true)}
      />
    );
  }

  return (
    <View style={styles.teamLogoPlaceholder}>
      <Text style={styles.teamLogoText}>{(name || 'FC').substring(0, 2).toUpperCase()}</Text>
    </View>
  );
};

export const CorrectScorePickerModal: React.FC<CorrectScorePickerModalProps> = ({
  visible,
  game,
  initialScore,
  initialReason = '',
  onClose,
  onSave,
  onClear
}) => {
  const [homeScore, setHomeScore] = useState<number>(0);
  const [awayScore, setAwayScore] = useState<number>(0);
  const [reason, setReason] = useState<string>('');
  const [isGeneratingReason, setIsGeneratingReason] = useState(false);

  useEffect(() => {
    if (visible && game) {
      setHomeScore(initialScore ? initialScore.homeScore : 0);
      setAwayScore(initialScore ? initialScore.awayScore : 0);
      setReason(initialReason || '');
    }
  }, [visible, game?.id, initialScore?.homeScore, initialScore?.awayScore, initialReason]);

  if (!game) return null;

  const handleGenerateAiReason = async () => {
    if (isGeneratingReason) return;
    try {
      setIsGeneratingReason(true);
      triggerHaptic();
      const generated = await mobileApi.requestPredictionReason(game, [
        {
          code: `CS_${homeScore}_${awayScore}`,
          label: `Exact Score ${homeScore} - ${awayScore}`,
          category: 'RESULT',
          spokenText: `${homeScore} to ${awayScore}`
        }
      ]);
      setReason(generated);
    } catch (err: any) {
      Alert.alert('AI Reason Error', err?.message || 'Could not generate reason.');
    } finally {
      setIsGeneratingReason(false);
    }
  };

  return (
    <Modal visible={visible} transparent={true} animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.card}>
          <View style={styles.header}>
            <Text style={styles.title}>Predict Exact Score</Text>
            <TouchableOpacity
              onPress={onClose}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            >
              <Ionicons name="close" size={22} color="#94a3b8" />
            </TouchableOpacity>
          </View>

          <View style={styles.teamsRow}>
            {/* Home Team Stepper */}
            <View style={styles.stepperColumn}>
              <TeamCrest name={game.homeTeam} logoUrl={game.homeTeamLogo} />
              <Text style={styles.teamName} numberOfLines={2}>
                {game.homeTeam}
              </Text>

              <TouchableOpacity
                style={styles.stepperBtn}
                onPress={() => {
                  triggerHaptic();
                  setHomeScore((s) => Math.min(20, s + 1));
                }}
                activeOpacity={0.7}
              >
                <Ionicons name="add" size={24} color="#f8fafc" />
              </TouchableOpacity>

              <Text style={styles.stepperValue}>{homeScore}</Text>

              <TouchableOpacity
                style={[styles.stepperBtn, homeScore === 0 && styles.stepperBtnDisabled]}
                onPress={() => {
                  if (homeScore > 0) {
                    triggerHaptic();
                    setHomeScore((s) => Math.max(0, s - 1));
                  }
                }}
                disabled={homeScore === 0}
                activeOpacity={0.7}
              >
                <Ionicons
                  name="remove"
                  size={24}
                  color={homeScore === 0 ? '#475569' : '#f8fafc'}
                />
              </TouchableOpacity>
            </View>

            <Text style={styles.colon}>:</Text>

            {/* Away Team Stepper */}
            <View style={styles.stepperColumn}>
              <TeamCrest name={game.awayTeam} logoUrl={game.awayTeamLogo} />
              <Text style={styles.teamName} numberOfLines={2}>
                {game.awayTeam}
              </Text>

              <TouchableOpacity
                style={styles.stepperBtn}
                onPress={() => {
                  triggerHaptic();
                  setAwayScore((s) => Math.min(20, s + 1));
                }}
                activeOpacity={0.7}
              >
                <Ionicons name="add" size={24} color="#f8fafc" />
              </TouchableOpacity>

              <Text style={styles.stepperValue}>{awayScore}</Text>

              <TouchableOpacity
                style={[styles.stepperBtn, awayScore === 0 && styles.stepperBtnDisabled]}
                onPress={() => {
                  if (awayScore > 0) {
                    triggerHaptic();
                    setAwayScore((s) => Math.max(0, s - 1));
                  }
                }}
                disabled={awayScore === 0}
                activeOpacity={0.7}
              >
                <Ionicons
                  name="remove"
                  size={24}
                  color={awayScore === 0 ? '#475569' : '#f8fafc'}
                />
              </TouchableOpacity>
            </View>
          </View>

          {/* Optional Reason Input + AI Reason Button */}
          <View style={styles.reasonSection}>
            <View style={styles.reasonHeader}>
              <Text style={styles.reasonLabel}>Reason (Optional)</Text>
              <TouchableOpacity
                style={styles.aiReasonBtn}
                onPress={handleGenerateAiReason}
                disabled={isGeneratingReason}
              >
                {isGeneratingReason ? (
                  <ActivityIndicator size="small" color="#fbbf24" />
                ) : (
                  <>
                    <Ionicons name="sparkles-outline" size={14} color="#fbbf24" />
                    <Text style={styles.aiReasonBtnText}>AI Reason</Text>
                  </>
                )}
              </TouchableOpacity>
            </View>
            <TextInput
              style={styles.reasonInput}
              placeholder="e.g., strong home attack and shaky away defense..."
              placeholderTextColor="#64748b"
              value={reason}
              onChangeText={setReason}
              multiline
              maxLength={180}
            />
          </View>

          {/* Actions */}
          <View style={styles.actions}>
            {initialScore && onClear && (
              <TouchableOpacity
                style={styles.clearBtn}
                onPress={() => {
                  triggerHaptic();
                  onClear();
                }}
              >
                <Text style={styles.clearBtnText}>Clear</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              style={styles.saveBtn}
              onPress={() => {
                triggerHaptic();
                onSave({ homeScore, awayScore }, reason.trim());
              }}
            >
              <Text style={styles.saveBtnText}>Save Score ({homeScore} - {awayScore})</Text>
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(12, 14, 15, 0.86)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20
  },
  card: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: THEME.colors.surfaceLow,
    borderRadius: THEME.borderRadius.xl,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    padding: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.5,
    shadowRadius: 18,
    elevation: 14
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16
  },
  title: {
    color: THEME.colors.textPrimary,
    fontSize: 17,
    fontWeight: '800'
  },
  teamsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8
  },
  stepperColumn: {
    flex: 1,
    alignItems: 'center'
  },
  teamLogo: {
    width: 44,
    height: 44,
    marginBottom: 6
  },
  teamLogoPlaceholder: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: THEME.colors.surfaceHigh,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6
  },
  teamLogoText: {
    color: '#e2e8f0',
    fontSize: 13,
    fontWeight: 'bold'
  },
  teamName: {
    color: '#cbd5e1',
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
    minHeight: 32,
    marginBottom: 8
  },
  stepperBtn: {
    width: 48,
    height: 42,
    borderRadius: 12,
    backgroundColor: '#1e293b',
    borderWidth: 1,
    borderColor: '#334155',
    alignItems: 'center',
    justifyContent: 'center'
  },
  stepperBtnDisabled: {
    opacity: 0.45
  },
  stepperValue: {
    color: '#ffffff',
    fontSize: 34,
    fontWeight: '900',
    marginVertical: 8
  },
  colon: {
    color: '#64748b',
    fontSize: 28,
    fontWeight: '900',
    marginTop: 58
  },
  reasonSection: {
    marginTop: 16,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#1e293b'
  },
  reasonHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6
  },
  reasonLabel: {
    color: '#94a3b8',
    fontSize: 12,
    fontWeight: '700'
  },
  aiReasonBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(251, 191, 36, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(251, 191, 36, 0.35)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8
  },
  aiReasonBtnText: {
    color: '#fbbf24',
    fontSize: 11,
    fontWeight: '700'
  },
  reasonInput: {
    backgroundColor: '#020617',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: '#f8fafc',
    fontSize: 13,
    minHeight: 54,
    textAlignVertical: 'top'
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 16
  },
  clearBtn: {
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.4)'
  },
  clearBtnText: {
    color: '#ef4444',
    fontSize: 13,
    fontWeight: '700'
  },
  saveBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: '#f59e0b',
    alignItems: 'center'
  },
  saveBtnText: {
    color: '#0f172a',
    fontSize: 14,
    fontWeight: '900'
  }
});
