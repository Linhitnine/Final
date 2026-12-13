import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { AppScreen, Brand, EmptyState, LoadingState } from '@/components/ui';
import { palette, radii, shadows } from '@/constants/design';
import { useTravel } from '@/context/TravelContext';
import { apiRequest, formatDate, parseJsonData, PlaceSuggestion, PlaceSuggestionResponse } from '@/lib/api';

export default function MapScreen() {
  const { activeTrip } = useTravel();
  const [places, setPlaces] = useState<PlaceSuggestion[]>([]);
  const [selected, setSelected] = useState<PlaceSuggestion | null>(null);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function loadPlaces(note = '') {
    if (!activeTrip) return;
    setLoading(true);
    setError('');
    try {
      const raw = await apiRequest<string>('/api/v1/ai/suggest-places', {
        method: 'POST',
        body: JSON.stringify({
          city: activeTrip.destination,
          type: null,
          specialNote: note || 'Địa điểm nổi bật phù hợp hành trình',
          count: 6,
        }),
      });
      const response = parseJsonData<PlaceSuggestionResponse>(raw);
      const parsed = response.suggestions.filter((place) => Number.isFinite(Number(place.latitude)) && Number.isFinite(Number(place.longitude)));
      setPlaces(parsed);
      setSelected(parsed[0] ?? null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Chưa thể tải địa điểm.');
      setPlaces([]);
      setSelected(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadPlaces().catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTrip?.id]);

  function openMap(place?: PlaceSuggestion) {
    const lat = place ? place.latitude : undefined;
    const lng = place ? place.longitude : undefined;
    const destination = lat && lng ? `${lat},${lng}` : encodeURIComponent(activeTrip?.destination ?? 'Vietnam');
    void Linking.openURL(`https://www.openstreetmap.org/?mlat=${lat ?? ''}&mlon=${lng ?? ''}&q=${destination}`);
  }

  if (!activeTrip) {
    return (
      <AppScreen>
        <View style={styles.emptyTop}><Brand compact /><Text style={styles.emptyHeading}>Bản đồ hành trình</Text></View>
        <EmptyState icon="navigate-outline" title="Chưa chọn chuyến đi" message="Tạo hoặc chọn một chuyến đi để xem địa điểm." />
      </AppScreen>
    );
  }

  return (
    <AppScreen scroll={false} style={styles.content}>
      <View style={styles.topbar}>
        <Brand compact />
        <Pressable onPress={() => loadPlaces(query)} style={styles.roundButton}>
          <Ionicons name="sparkles-outline" size={18} color={palette.ink} />
        </Pressable>
      </View>

      <View style={styles.mapFallback}>
        <View style={styles.routeHeader}>
          <Text style={styles.routeEyebrow}>AI TRAVEL MAP</Text>
          <Text style={styles.routeTitle}>{activeTrip.destination}</Text>
          <Text style={styles.routeMeta}>{formatDate(activeTrip.startDate)} - {activeTrip.durationDays} ngày</Text>
        </View>

        <View style={styles.searchCard}>
          <Ionicons name="search" size={18} color={palette.ink} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            onSubmitEditing={() => loadPlaces(query)}
            placeholder="Tìm địa điểm..."
            placeholderTextColor="#777D77"
            style={styles.searchInput}
          />
          <Pressable onPress={() => loadPlaces(query)} style={styles.searchButton}>
            <Ionicons name="arrow-forward" size={18} color={palette.ink} />
          </Pressable>
        </View>

        {loading ? <LoadingState label="Đang tìm địa điểm..." /> : error ? (
          <View style={styles.message}><Text style={styles.messageText}>{error}</Text></View>
        ) : (
          <ScrollView contentContainerStyle={styles.placeList} showsVerticalScrollIndicator={false}>
            {places.map((place, index) => (
              <Pressable key={`${place.name}-${index}`} onPress={() => setSelected(place)} style={[styles.placeCard, selected?.name === place.name && styles.placeCardActive]}>
                <View style={styles.placeIcon}><Ionicons name="location" size={18} color={palette.forest} /></View>
                <View style={styles.placeCopy}>
                  <Text style={styles.placeName}>{place.name}</Text>
                  {!!place.address && <Text style={styles.placeAddress}>{place.address}</Text>}
                </View>
                <Pressable onPress={() => openMap(place)} style={styles.openButton}>
                  <Ionicons name="navigate" size={16} color={palette.white} />
                </Pressable>
              </Pressable>
            ))}
            {!places.length && <EmptyState icon="map-outline" title="Chưa có địa điểm" message="Thử tìm kiếm với một từ khóa cụ thể." />}
          </ScrollView>
        )}

        {!!selected && (
          <Pressable onPress={() => openMap(selected)} style={styles.mapButton}>
            <Ionicons name="map-outline" size={18} color={palette.white} />
            <Text style={styles.mapButtonText}>Mở {selected.name} trên bản đồ</Text>
          </Pressable>
        )}
      </View>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  content: { flex: 1, paddingHorizontal: 0, paddingTop: 0 },
  emptyTop: { flexDirection: 'row', alignItems: 'center', gap: 16, marginBottom: 20 },
  emptyHeading: { color: palette.ink, fontSize: 18, fontWeight: '900' },
  topbar: { height: 70, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  roundButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.lime, borderRadius: 22 },
  mapFallback: { flex: 1, paddingHorizontal: 18, paddingBottom: 100, backgroundColor: palette.cream },
  routeHeader: { padding: 18, backgroundColor: palette.ink, borderRadius: radii.lg, ...shadows.dark },
  routeEyebrow: { color: palette.lime, fontSize: 8, fontWeight: '900', letterSpacing: 1.2 },
  routeTitle: { marginTop: 5, color: palette.white, fontSize: 24, fontWeight: '900' },
  routeMeta: { marginTop: 4, color: 'rgba(255,255,255,0.65)', fontSize: 10 },
  searchCard: { height: 54, marginTop: 12, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: palette.white, borderWidth: 1, borderColor: palette.line, borderRadius: radii.pill, ...shadows.card },
  searchInput: { flex: 1, color: palette.ink, fontSize: 12 },
  searchButton: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.lime, borderRadius: 18 },
  placeList: { gap: 10, paddingTop: 12, paddingBottom: 16 },
  placeCard: { minHeight: 72, padding: 12, flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: palette.white, borderWidth: 1, borderColor: palette.line, borderRadius: radii.md },
  placeCardActive: { borderColor: palette.forestLight },
  placeIcon: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.sage, borderRadius: 14 },
  placeCopy: { flex: 1 },
  placeName: { color: palette.ink, fontSize: 13, fontWeight: '900' },
  placeAddress: { marginTop: 3, color: palette.muted, fontSize: 10 },
  openButton: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.forest, borderRadius: 18 },
  message: { marginTop: 12, padding: 16, backgroundColor: '#FFF1F0', borderRadius: radii.md },
  messageText: { color: '#9F3A32', fontSize: 12 },
  mapButton: { minHeight: 52, marginTop: 4, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: palette.forest, borderRadius: radii.pill },
  mapButtonText: { color: palette.white, fontSize: 12, fontWeight: '900' },
});
