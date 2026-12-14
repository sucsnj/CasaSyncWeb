export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export interface Database {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string
          username: string | null
          full_name: string | null
          avatar_url: string | null
          user_role: Database['public']['Enums']['user_role']
          points: number
          created_at: string
          updated_at: string
        }
        Insert: {
          id: string
          username?: string | null
          full_name?: string | null
          avatar_url?: string | null
          user_role: Database['public']['Enums']['user_role']
          points?: number
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          username?: string | null
          full_name?: string | null
          avatar_url?: string | null
          user_role?: Database['public']['Enums']['user_role']
          points?: number
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'profiles_id_fkey'
            columns: ['id']
            isOneToOne: true
            referencedRelation: 'users'
            referencedColumns: ['id']
          }
        ]
      }
      houses: {
        Row: {
          id: string
          name: string
          code: string
          owner_id: string
          image_url: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          name: string
          code: string
          owner_id: string
          image_url?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          name?: string
          code?: string
          owner_id?: string
          image_url?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'houses_owner_id_fkey'
            columns: ['owner_id']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          }
        ]
      }
      house_settings: {
        Row: {
          house_id: string
          key: string
          value: Json
          updated_by: string | null
          updated_at: string
        }
        Insert: {
          house_id: string
          key: string
          value: Json
          updated_by?: string | null
          updated_at?: string
        }
        Update: {
          house_id?: string
          key?: string
          value?: Json
          updated_by?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'house_settings_house_id_fkey'
            columns: ['house_id']
            isOneToOne: true
            referencedRelation: 'houses'
            referencedColumns: ['id']
          }
        ]
      }
      house_members: {
        Row: {
          id: string
          house_id: string
          profile_id: string
          role: Database['public']['Enums']['member_role']
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          house_id: string
          profile_id: string
          role?: Database['public']['Enums']['member_role']
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          house_id?: string
          profile_id?: string
          role?: Database['public']['Enums']['member_role']
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'house_members_house_id_fkey'
            columns: ['house_id']
            isOneToOne: false
            referencedRelation: 'houses'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'house_members_profile_id_fkey'
            columns: ['profile_id']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          }
        ]
      }
      tasks: {
        Row: {
          id: string
          house_id: string
          title: string
          description: string | null
          points: number
          status: Database['public']['Enums']['task_status']
          assigned_to: string | null
          created_by: string
          completed_by: string | null
          completed_at: string | null
          due_date: string | null
          image_url: string | null
          attachment_name: string | null
          attachment_type: string | null
          attachment_chest_item_id: string | null
          extension_requested: boolean
          extension_reason: string | null
          extension_count: number
          decay_started_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          house_id: string
          title: string
          description?: string | null
          points?: number
          status?: Database['public']['Enums']['task_status']
          assigned_to?: string | null
          created_by: string
          completed_by?: string | null
          completed_at?: string | null
          due_date?: string | null
          image_url?: string | null
          attachment_name?: string | null
          attachment_type?: string | null
          attachment_chest_item_id?: string | null
          extension_requested?: boolean
          extension_reason?: string | null
          extension_count?: number
          decay_started_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          house_id?: string
          title?: string
          description?: string | null
          points?: number
          status?: Database['public']['Enums']['task_status']
          assigned_to?: string | null
          created_by?: string
          completed_by?: string | null
          completed_at?: string | null
          due_date?: string | null
          image_url?: string | null
          attachment_name?: string | null
          attachment_type?: string | null
          attachment_chest_item_id?: string | null
          extension_requested?: boolean
          extension_reason?: string | null
          extension_count?: number
          decay_started_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'tasks_house_id_fkey'
            columns: ['house_id']
            isOneToOne: false
            referencedRelation: 'houses'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'tasks_assigned_to_fkey'
            columns: ['assigned_to']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'tasks_created_by_fkey'
            columns: ['created_by']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'tasks_attachment_chest_item_id_fkey'
            columns: ['attachment_chest_item_id']
            isOneToOne: false
            referencedRelation: 'chest_items'
            referencedColumns: ['id']
          }
        ]
      }
      rewards: {
        Row: {
          id: string
          house_id: string
          active: boolean
          title: string
          description: string | null
          points_cost: number
          emoji: string | null
          image_url: string | null
          /** Limite de resgates por dia (0 = ilimitado) - ver ADR-0028. */
          daily_limit: number
          /** Limite de resgates por mÃªs (0 = ilimitado) - ver ADR-0028. */
          monthly_limit: number
          /** `loan` = emprÃ©stimo de pontos; null = recompensa genÃ©rica. */
          type: 'loan' | null
          /** Montante creditado na aprovaÃ§Ã£o (somente loan). */
          loan_amount: number | null
          /** Parcela abatida por tarefa aprovada (somente loan). */
          loan_installment: number | null
          /** Juros cobrados sobre o empréstimo (somente loan; total a pagar = amount + interest). */
          loan_interest: number | null
          created_by: string
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          house_id: string
          active?: boolean
          title: string
          description?: string | null
          points_cost: number
          emoji?: string | null
          image_url?: string | null
          daily_limit?: number
          monthly_limit?: number
          type?: 'loan' | null
          loan_amount?: number | null
          loan_installment?: number | null
          loan_interest?: number | null
          created_by: string
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          house_id?: string
          active?: boolean
          title?: string
          description?: string | null
          points_cost?: number
          emoji?: string | null
          image_url?: string | null
          daily_limit?: number
          monthly_limit?: number
          type?: 'loan' | null
          loan_amount?: number | null
          loan_installment?: number | null
          loan_interest?: number | null
          created_by?: string
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'rewards_house_id_fkey'
            columns: ['house_id']
            isOneToOne: false
            referencedRelation: 'houses'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'rewards_created_by_fkey'
            columns: ['created_by']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          }
        ]
      }
      reward_redemptions: {
        Row: {
          id: string
          house_id: string
          reward_id: string
          profile_id: string
          status: Database['public']['Enums']['redemption_status']
          approved_by: string | null
          points_cost: number
          /** Snapshot dos termos do empréstimo no pedido (null fora de loan). */
          loan_amount: number | null
          loan_installment: number | null
          loan_interest: number | null
          resolved_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          house_id: string
          reward_id: string
          profile_id: string
          status?: Database['public']['Enums']['redemption_status']
          approved_by?: string | null
          points_cost: number
          loan_amount?: number | null
          loan_installment?: number | null
          loan_interest?: number | null
          resolved_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          house_id?: string
          reward_id?: string
          profile_id?: string
          status?: Database['public']['Enums']['redemption_status']
          approved_by?: string | null
          points_cost?: number
          loan_amount?: number | null
          loan_installment?: number | null
          loan_interest?: number | null
          resolved_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'reward_redemptions_house_id_fkey'
            columns: ['house_id']
            isOneToOne: false
            referencedRelation: 'houses'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'reward_redemptions_reward_id_fkey'
            columns: ['reward_id']
            isOneToOne: false
            referencedRelation: 'rewards'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'reward_redemptions_profile_id_fkey'
            columns: ['profile_id']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          }
        ]
      }
      reward_suggestions: {
        Row: {
          id: string
          house_id: string
          profile_id: string
          title: string
          description: string | null
          points_cost: number | null
          image_url: string | null
          status: 'PENDING' | 'APPROVED' | 'REJECTED'
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          house_id: string
          profile_id: string
          title: string
          description?: string | null
          points_cost?: number | null
          image_url?: string | null
          status?: 'PENDING' | 'APPROVED' | 'REJECTED'
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          house_id?: string
          profile_id?: string
          title?: string
          description?: string | null
          points_cost?: number | null
          image_url?: string | null
          status?: 'PENDING' | 'APPROVED' | 'REJECTED'
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'reward_suggestions_house_id_fkey'
            columns: ['house_id']
            isOneToOne: false
            referencedRelation: 'houses'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'reward_suggestions_profile_id_fkey'
            columns: ['profile_id']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          },
        ]
      }
      dependent_loans: {
        Row: {
          id: string
          dependent_id: string
          reward_id: string
          initial_amount: number
          remaining_amount: number
          installment_amount: number
          status: 'active' | 'paid'
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          dependent_id: string
          reward_id: string
          initial_amount: number
          remaining_amount: number
          installment_amount: number
          status?: 'active' | 'paid'
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          dependent_id?: string
          reward_id?: string
          initial_amount?: number
          remaining_amount?: number
          installment_amount?: number
          status?: 'active' | 'paid'
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'dependent_loans_dependent_id_fkey'
            columns: ['dependent_id']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'dependent_loans_reward_id_fkey'
            columns: ['reward_id']
            isOneToOne: false
            referencedRelation: 'rewards'
            referencedColumns: ['id']
          },
        ]
      }
      chest_items: {
        Row: {
          id: string
          house_id: string
          title: string
          file_url: string
          file_name: string | null
          file_type: string
          file_size: number | null
          created_by: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          house_id: string
          title: string
          file_url: string
          file_name?: string | null
          file_type: string
          file_size?: number | null
          created_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          house_id?: string
          title?: string
          file_url?: string
          file_name?: string | null
          file_type?: string
          file_size?: number | null
          created_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'chest_items_house_id_fkey'
            columns: ['house_id']
            isOneToOne: false
            referencedRelation: 'houses'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'chest_items_created_by_fkey'
            columns: ['created_by']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          },
        ]
      }
      achievements: {
        Row: {
          id: string
          house_id: string
          title: string
          description: string | null
          icon: string | null
          image_url: string | null
          reward_points: number
          target_count: number
          metric_type:
            | 'TASKS_APPROVED'
            | 'TASKS_REJECTED'
            | 'REWARDS_CLAIMED'
            | 'CUSTOM_REWARDS_APPROVED'
            | 'APP_LOGIN_DAYS'
            | 'STREAK_LOGIN_DAYS'
            | 'EARNED_POINTS'
            | 'MANUAL'
          is_repeatable: boolean
          max_level: number
          level_multiplier: number
          is_secret: boolean
          created_by: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          house_id: string
          title: string
          description?: string | null
          icon?: string | null
          image_url?: string | null
          reward_points?: number
          target_count?: number
          metric_type?:
            | 'TASKS_APPROVED'
            | 'TASKS_REJECTED'
            | 'REWARDS_CLAIMED'
            | 'CUSTOM_REWARDS_APPROVED'
            | 'APP_LOGIN_DAYS'
            | 'STREAK_LOGIN_DAYS'
            | 'EARNED_POINTS'
            | 'MANUAL'
          is_repeatable?: boolean
          max_level?: number
          level_multiplier?: number
          is_secret?: boolean
          created_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          house_id?: string
          title?: string
          description?: string | null
          icon?: string | null
          image_url?: string | null
          reward_points?: number
          target_count?: number
          metric_type?:
            | 'TASKS_APPROVED'
            | 'TASKS_REJECTED'
            | 'REWARDS_CLAIMED'
            | 'CUSTOM_REWARDS_APPROVED'
            | 'APP_LOGIN_DAYS'
            | 'STREAK_LOGIN_DAYS'
            | 'EARNED_POINTS'
            | 'MANUAL'
          is_repeatable?: boolean
          max_level?: number
          level_multiplier?: number
          is_secret?: boolean
          created_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'achievements_house_id_fkey'
            columns: ['house_id']
            isOneToOne: false
            referencedRelation: 'houses'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'achievements_created_by_fkey'
            columns: ['created_by']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          }
        ]
      }
      dependent_achievements: {
        Row: {
          id: string
          achievement_id: string
          profile_id: string
          house_id: string
          level: number
          current_progress: number
          unlocked_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          achievement_id: string
          profile_id: string
          house_id: string
          level?: number
          current_progress?: number
          unlocked_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          achievement_id?: string
          profile_id?: string
          house_id?: string
          level?: number
          current_progress?: number
          unlocked_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'dependent_achievements_achievement_id_fkey'
            columns: ['achievement_id']
            isOneToOne: false
            referencedRelation: 'achievements'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'dependent_achievements_profile_id_fkey'
            columns: ['profile_id']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'dependent_achievements_house_id_fkey'
            columns: ['house_id']
            isOneToOne: false
            referencedRelation: 'houses'
            referencedColumns: ['id']
          }
        ]
      }
      dependent_stats: {
        Row: {
          profile_id: string
          house_id: string
          tasks_approved_count: number
          tasks_rejected_count: number
          rewards_claimed_count: number
          custom_rewards_approved_count: number
          app_login_days_count: number
          streak_login_days: number
          last_login_day: string | null
          updated_at: string
        }
        Insert: {
          profile_id: string
          house_id: string
          tasks_approved_count?: number
          tasks_rejected_count?: number
          rewards_claimed_count?: number
          custom_rewards_approved_count?: number
          app_login_days_count?: number
          streak_login_days?: number
          last_login_day?: string | null
          updated_at?: string
        }
        Update: {
          profile_id?: string
          house_id?: string
          tasks_approved_count?: number
          tasks_rejected_count?: number
          rewards_claimed_count?: number
          custom_rewards_approved_count?: number
          app_login_days_count?: number
          streak_login_days?: number
          last_login_day?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'dependent_stats_profile_id_fkey'
            columns: ['profile_id']
            isOneToOne: true
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'dependent_stats_house_id_fkey'
            columns: ['house_id']
            isOneToOne: false
            referencedRelation: 'houses'
            referencedColumns: ['id']
          }
        ]
      }
      dependent_punishments: {
        Row: {
          id: string
          house_id: string
          profile_id: string
          level: number
          description: string | null
          duration_days: number | null
          expires_at: string | null
          created_by: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          house_id: string
          profile_id: string
          level?: number
          description?: string | null
          duration_days?: number | null
          expires_at?: string | null
          created_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          house_id?: string
          profile_id?: string
          level?: number
          description?: string | null
          duration_days?: number | null
          expires_at?: string | null
          created_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'dependent_punishments_house_id_fkey'
            columns: ['house_id']
            isOneToOne: false
            referencedRelation: 'houses'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'dependent_punishments_profile_id_fkey'
            columns: ['profile_id']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'dependent_punishments_created_by_fkey'
            columns: ['created_by']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          }
        ]
      }
      comunicados: {
        Row: {
          id: string
          house_id: string
          created_by: string | null
          title: string
          description: string
          published: boolean
          repeats_total: number
          repeat_interval_days: number
          repeat_weekdays: number[]
           repeat_time: string
           confirmation_answers: string[] | null
           confirmation_correct_index: number | null
           confirmation_wrong_points: number
           created_at: string
           updated_at: string
         }
         Insert: {
          id?: string
          house_id: string
          created_by?: string | null
          title: string
          description: string
          published?: boolean
          repeats_total?: number
          repeat_interval_days?: number
          repeat_weekdays?: number[]
           repeat_time?: string
           confirmation_answers?: string[] | null
           confirmation_correct_index?: number | null
           confirmation_wrong_points?: number
           created_at?: string
           updated_at?: string
         }
         Update: {
          id?: string
          house_id?: string
          created_by?: string | null
          title?: string
          description?: string
          published?: boolean
          repeats_total?: number
          repeat_interval_days?: number
          repeat_weekdays?: number[]
           repeat_time?: string
           confirmation_answers?: string[] | null
           confirmation_correct_index?: number | null
           confirmation_wrong_points?: number
           created_at?: string
           updated_at?: string
         }
         Relationships: [
           {
             foreignKeyName: 'comunicados_house_id_fkey'
            columns: ['house_id']
            isOneToOne: false
            referencedRelation: 'houses'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'comunicados_created_by_fkey'
            columns: ['created_by']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          }
        ]
      }
      comunicado_deliveries: {
        Row: {
          id: string
          comunicado_id: string
          profile_id: string
          house_id: string
           delivered_count: number
           failed_attempts: number
           last_confirmed_at: string | null
           last_occurrence_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          comunicado_id: string
          profile_id: string
          house_id: string
           delivered_count?: number
           failed_attempts?: number
           last_confirmed_at?: string | null
           last_occurrence_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          comunicado_id?: string
          profile_id?: string
          house_id?: string
           delivered_count?: number
           failed_attempts?: number
           last_confirmed_at?: string | null
           last_occurrence_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'comunicado_deliveries_comunicado_id_fkey'
            columns: ['comunicado_id']
            isOneToOne: false
            referencedRelation: 'comunicados'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'comunicado_deliveries_profile_id_fkey'
            columns: ['profile_id']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'comunicado_deliveries_house_id_fkey'
            columns: ['house_id']
            isOneToOne: false
            referencedRelation: 'houses'
            referencedColumns: ['id']
          }
        ]
      }
      notifications: {
        Row: {
          id: string
          house_id: string
          recipient_id: string
          actor_id: string | null
          type: string
          title: string
          body: string
          link: string | null
          image_url: string | null
          message_id: string | null
          read_at: string | null
          created_at: string
        }
        Insert: {
          id?: string
          house_id: string
          recipient_id: string
          actor_id?: string | null
          type: string
          title: string
          body: string
          link?: string | null
          image_url?: string | null
          message_id?: string | null
          read_at?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          house_id?: string
          recipient_id?: string
          actor_id?: string | null
          type?: string
          title?: string
          body?: string
          link?: string | null
          image_url?: string | null
          message_id?: string | null
          read_at?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'notifications_house_id_fkey'
            columns: ['house_id']
            isOneToOne: false
            referencedRelation: 'houses'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'notifications_recipient_id_fkey'
            columns: ['recipient_id']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'notifications_actor_id_fkey'
            columns: ['actor_id']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          }
        ]
}
  }
  push_subscriptions: {
    Row: {
      id: string
      user_id: string
      house_id: string
      endpoint: string
      p256dh: string
      auth: string
      user_agent: string | null
      created_at: string
      updated_at: string
    }
    Insert: {
      id?: string
      user_id: string
      house_id: string
      endpoint: string
      p256dh: string
      auth: string
      user_agent?: string | null
      created_at?: string
      updated_at?: string
    }
    Update: {
      id?: string
      user_id?: string
      house_id?: string
      endpoint?: string
      p256dh?: string
      auth?: string
      user_agent?: string | null
      created_at?: string
      updated_at?: string
    }
    Relationships: [
      {
        foreignKeyName: 'push_subscriptions_user_id_fkey'
        columns: ['user_id']
        isOneToOne: false
        referencedRelation: 'profiles'
        referencedColumns: ['id']
      },
      {
        foreignKeyName: 'push_subscriptions_house_id_fkey'
        columns: ['house_id']
        isOneToOne: false
        referencedRelation: 'houses'
        referencedColumns: ['id']
      },
    ]
  }
  Views: {
      [_ in never]: never
    }
    Functions: {
      [_ in never]: never
    }
    Enums: {
      user_role: 'ADMIN' | 'DEPENDENT'
      member_role: 'ADMIN' | 'DEPENDENT'
      task_status:
        | 'PENDING'
        | 'IN_PROGRESS'
        | 'COMPLETED'
        | 'APPROVED'
        | 'NOT_DELIVERED'
        | 'ON_HOLD'
      redemption_status: 'PENDING' | 'APPROVED' | 'REJECTED'
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

export type Tables<T extends keyof Database['public']['Tables']> =
  Database['public']['Tables'][T]['Row']

export type Enums<T extends keyof Database['public']['Enums']> =
  Database['public']['Enums'][T]